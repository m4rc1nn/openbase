import type { DbClient } from "@openbase/database";
import type { SalesQuery, SalesReport } from "@openbase/contracts";
import { sql } from "drizzle-orm";

export function createSalesDashboard(db: DbClient) {
  return async (tenant: string, query: SalesQuery): Promise<SalesReport> => {
    // Half-open local calendar windows handle both DST transitions.
    const [row] = await db.execute<{ report: SalesReport }>(sql`
      with dates as (
        select ${query.from}::date as first_day, ${query.to}::date + 1 as after_last,
          now() at time zone 'Europe/Warsaw' as stamp
      ), bounds as (
        select *, first_day - (after_last - first_day) as prior_day,
          first_day=stamp::date and after_last=first_day+1 as live from dates
      ), channels as (
        select id, name, upper(provider) as provider from integrations
        where account_id=${tenant} and type='MARKETPLACE'
      ), filtered as (
        select o.id,c.id as account,o.currency,o.total_gross,o.status,o.payment_status,
          purchased at time zone 'Europe/Warsaw' as local_time
        from orders o join channels c on c.id=o.integration_id cross join bounds
        cross join lateral (select coalesce(o.external_created_at,o.created_at) as purchased) p
        where o.account_id=${tenant} and o.deleted_at is null
          and purchased >= ((case when live then date_trunc('month',stamp)-interval '1 month'
            else prior_day::timestamp end) at time zone 'Europe/Warsaw')
          and purchased < (after_last::timestamp at time zone 'Europe/Warsaw')
          and purchased <= now()
          ${query.integrationId ? sql`and c.id=${query.integrationId}` : sql.empty()}
          ${query.provider ? sql`and c.provider=${query.provider}` : sql.empty()}
      ), comparisons as (
        select period,currency,case when period='weekAgo' then extract(hour from local_time)::int else 0 end as slot,
          sum(total_gross) as gross,count(*) as orders
        from filtered cross join bounds cross join lateral (values
          ('weekAgo',first_day-7,stamp-interval '7 days'),
          ('monthAgo',(stamp-interval '1 month')::date,stamp-interval '1 month'),
          ('thisMonth',date_trunc('month',stamp)::date,stamp),
          ('priorMonth',(date_trunc('month',stamp)-interval '1 month')::date,stamp-interval '1 month')
        ) periods(period,starts,ends)
        where live and status<>'CANCELLED' and local_time>=starts and local_time<=ends
        group by period,currency,slot
      ), eligible as (
        select o.id, o.account, o.currency, o.total_gross, o.status='CANCELLED' as cancelled,
          o.payment_status='UNPAID' as unpaid, local_time::date < first_day as previous,
          case when after_last-first_day=1 then extract(hour from local_time)::int
            else local_time::date - (case when local_time::date < first_day then prior_day else first_day end)
          end as slot
        from filtered o cross join bounds
        where local_time>=prior_day and (not live or local_time::time<=stamp::time)
      ), items as (
        select e.id, e.currency,e.previous,i.name,i.sku,i.quantity,i.unit_price_gross
        from eligible e join order_items i on i.order_id=e.id where not e.cancelled
      ), quantities as (
        select id,sum(quantity) as units from items group by id
      ), buckets as (
        select account,currency,previous,slot,
          count(*) filter(where not cancelled) as orders,
          coalesce(sum(total_gross) filter(where not cancelled),0) as gross,
          coalesce(sum(units),0) as units,
          coalesce(sum(total_gross) filter(where unpaid and not cancelled),0) as unpaid,
          coalesce(sum(total_gross) filter(where cancelled),0) as cancelled
        from eligible left join quantities using(id) group by account,currency,previous,slot
      ), sales as (
        select currency,sku,max(name) filter(where not previous) as name,
          sum(quantity) filter(where not previous) as units,
          sum(quantity*unit_price_gross) filter(where not previous) as gross,
          coalesce(sum(quantity) filter(where previous),0) as prior
        from items group by currency,sku,case when sku='' then name end
      ), ranked as (
        select *,row_number() over(partition by currency order by units desc,sku,name) as pos,
          row_number() over(partition by currency order by units::numeric/nullif(prior,0) desc nulls last,units desc,sku,name) as growth
        from sales where units>0
      )
      select jsonb_build_object(
        'queue',(select jsonb_build_object(
          'unpaid',count(*) filter(where status='NEW'),
          'due',count(*) filter(where status in ('PAID','PACKED') and
            case when pg_input_is_valid(deadline,'timestamptz')
              then deadline::timestamptz < ((stamp::date+1)::timestamp at time zone 'Europe/Warsaw')
              else false end))
          from orders cross join lateral (select coalesce(nullif(metadata->>'allegroDispatchDeadline',''),metadata->>'dispatchDeadline') as deadline) d
          where account_id=${tenant} and deleted_at is null and status in ('PAID','PACKED','NEW')),
        'asOf',to_char(stamp,'YYYY-MM-DD HH24:MI'),
        'comparisons',coalesce((select jsonb_agg(c) from comparisons c),'[]'),
        'accounts',coalesce((select jsonb_agg(c order by provider,name,id) from channels c),'[]'),
        'buckets',coalesce((select jsonb_agg(b) from buckets b),'[]'),
        'products',coalesce((select jsonb_agg(r order by pos) from ranked r where pos<=5 or (growth<=5 and units>prior and prior>0)),'[]')
      ) as report from bounds
    `);
    if (!row) throw new Error("Missing sales report");
    return row.report;
  };
}
