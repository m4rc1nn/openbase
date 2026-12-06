import type { DbClient } from "@openbase/database";
import type { SalesDashboard } from "@openbase/contracts";
import { sql } from "drizzle-orm";

export function createSalesDashboard(db: DbClient) {
  return async (tenant: string, days: number): Promise<SalesDashboard> => {
    const [row] = await db.execute<{ report: SalesDashboard }>(sql`
      with clock as (
        select now() as instant, now() at time zone 'Europe/Warsaw' as local_now
      ), windows as (
        select day_offset = 0 as today,
          (local_now::date - day_offset)::timestamp at time zone 'Europe/Warsaw' as start_at,
          case when day_offset = 0 then instant else
            (local_now - make_interval(days => day_offset)) at time zone 'Europe/Warsaw' end as end_at
        from clock cross join (values (0), (${days}::integer)) offsets(day_offset)
      ), accounts as (
        select id, name, upper(provider) as provider from integrations
        where account_id = ${tenant} and type = 'MARKETPLACE'
      ), periods as (
        select period, start_local::date as first_day,
          start_local at time zone 'Europe/Warsaw' as start_at,
          case when period in ('monthToDate','today') then instant
            else end_local at time zone 'Europe/Warsaw' end as end_at
        from clock cross join lateral (values
          ('monthToDate',date_trunc('month',local_now),local_now),
          ('week',date_trunc('day',local_now - interval '7 days'),local_now - interval '7 days'),
          ('monthAgo',date_trunc('day',local_now - interval '1 month'),local_now - interval '1 month'),
          ('today',date_trunc('day',local_now),local_now),
          ('yesterday',date_trunc('day',local_now - interval '1 day'),local_now - interval '1 day')
        ) limits(period,start_local,end_local)
      ), period_totals as (
        select period,a.id as account,o.currency,count(*) as orders,sum(o.total_gross) as gross
        from periods join orders o on coalesce(o.external_created_at,o.created_at) between start_at and end_at
        join accounts a on a.id=o.integration_id
        where o.account_id=${tenant} and o.deleted_at is null and o.status <> 'CANCELLED'
        group by period,a.id,o.currency
      ), eligible as (
        select o.id, a.id as account, o.currency, o.total_gross, w.today,
          extract(hour from coalesce(o.external_created_at,o.created_at) at time zone 'Europe/Warsaw')::int as hour
        from orders o join accounts a on a.id = o.integration_id
        join windows w on coalesce(o.external_created_at,o.created_at) >= w.start_at
          and coalesce(o.external_created_at,o.created_at) <= w.end_at
        where o.account_id = ${tenant} and o.deleted_at is null and o.status <> 'CANCELLED'
      ), buckets as (
        select account, currency, today, hour, count(*) as orders, sum(total_gross) as gross
        from eligible group by account, currency, today, hour
      ), products as (
        select i.sku, max(i.name) filter (where e.today) as name,
          sum(case when e.today then i.quantity else 0 end) as current,
          sum(case when e.today then 0 else i.quantity end) as previous
        from eligible e join order_items i on i.order_id = e.id where i.sku <> '' group by i.sku
      )
      select jsonb_build_object('asOf', instant,
        'dates', (select jsonb_object_agg(period,first_day) from periods),
        'periodTotals', coalesce((select jsonb_agg(p) from period_totals p),'[]'),
        'accounts', coalesce((select jsonb_agg(a order by provider,name,id) from accounts a),'[]'),
        'buckets', coalesce((select jsonb_agg(b) from buckets b),'[]'),
        'rising', (select to_jsonb(p) from products p where current > previous
          order by current - previous desc, current desc, sku limit 1)
      ) as report from clock
    `);
    if (!row) throw new Error("Missing sales dashboard result");
    return row.report;
  };
}
