import styles from "./page.module.css";

interface GuideSection {
  readonly id: string;
  readonly title: string;
  readonly summary: string;
  readonly steps: readonly string[];
}

const GUIDE_SECTIONS: readonly GuideSection[] = [
  {
    id: "daily-orders",
    title: "1. Codzienna obsługa zamówień Allegro",
    summary:
      "Kolejka zamówień w OpenBase ustawia na górze paczki z najbliższym terminem wysyłki Allegro, a następnie najstarsze zamówienia (FIFO).",
    steps: [
      "Otwórz zakładkę Zamówienia (/orders), aby zobaczyć listę zamówień z miniaturą produktu, ilością, kupującym, sposobem dostawy oraz statusem płatności.",
      "Zwróć uwagę na czerwone i żółte oznaczenia: pilny termin wysyłki, prośbę o fakturę oraz wiadomość od kupującego.",
      "Aby przejść do pakowania, kliknij Pakuj przy wybranym zamówieniu albo otwórz bezpośrednio Stanowisko pakowania (/packing).",
      "Pamiętaj: samo wygenerowanie etykiety oznacza paczkę jako Spakowaną, a nie Wysłaną. Dopiero po fizycznym przekazaniu paczki kurierowi lub do paczkomatu oznacz zamówienie jako Wysłane — wtedy stan w magazynie MAIN zostaje trwale zdjęty.",
    ],
  },
  {
    id: "cod-and-invoices",
    title: "2. Sprawdzanie pobrań (COD), faktur i wiadomości",
    summary:
      "System automatycznie wylicza kwotę pobrania na podstawie wartości produktów, kosztu wysyłki, rabatów i ewentualnych wpłat częściowych.",
    steps: [
      "Przy zamówieniach za pobraniem sprawdź kwotę wyświetlaną w badge Pobranie (COD) przed wygenerowaniem etykiety.",
      "Jeżeli przy pobraniu pojawia się blokada wysyłki (brak jednoznacznej kwoty lub niezgodna waluta), nie nadawaj paczki w ciemno — otwórz szczegóły zamówienia i zweryfikuj płatność w Allegro.",
      "Jeżeli kupujący zaznaczył Fakturę lub zostawił wiadomość do zamówienia, ikona i treść notatki pojawią się bezpośrednio w widoku pakowania oraz w szczegółach zamówienia.",
    ],
  },
  {
    id: "labels-100x150",
    title: "3. Drukowanie etykiet 100x150 mm (PDF) na drukarce termicznej",
    summary:
      "OpenBase w pierwszej kolejności korzysta z istniejącej przesyłki lub usługi Wysyłam z Allegro (WzA), a kuriera bezpośredniego używa jako zapasowego wyjścia.",
    steps: [
      "Na stanowisku pakowania sprawdź produkty i ilości (ilości większe niż 1 szt. są wyraźnie podświetlone), a następnie kliknij Wygeneruj etykietę.",
      "Po utworzeniu etykiety kliknij Otwórz do druku (100x150 mm), aby otworzyć PDF gotowy do druku na drukarce termicznej, lub Pobierz PDF, aby zapisać plik z czytelną nazwą (np. etykieta-numer-nazwisko.pdf).",
      "W oknie drukowania przeglądarki wybierz drukarkę termiczną, format papieru 100 x 150 mm (A6) oraz skalę 100% (bez dopasowywania do strony).",
      "Aby wydrukować wiele etykiet naraz, zaznacz spakowane zamówienia na liście Zamówień i kliknij Drukuj etykiety — otrzymasz jeden wspólny plik PDF ze wszystkimi etykietami.",
    ],
  },
  {
    id: "returns",
    title: "4. Obsługa zwrotów i kontrola stanu magazynu (MAIN)",
    summary:
      "OpenBase prowadzi jeden główny magazyn (MAIN) na konto. Zwrot zamówienia nigdy nie dodaje towaru z powrotem automatycznie.",
    steps: [
      "Gdy przesyłka wraca od klienta i zamówienie otrzyma status Zwrot, stan magazynowy pozostaje bez zmian do czasu fizycznego sprawdzenia paczki.",
      "Po odebraniu i obejrzeniu zwróconego towaru otwórz kartę produktu i ręcznie zwiększ stan w magazynie MAIN tylko dla pełnowartościowych sztuk.",
      "Każda zmiana stanu oraz rezerwacja jest zapisywana w historii ruchów magazynowych.",
    ],
  },
];

export default function Home() {
  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <header style={{ maxWidth: "760px" }}>
          <p
            style={{
              fontSize: "0.875rem",
              fontWeight: 600,
              textTransform: "uppercase",
              letterSpacing: "0.06em",
              opacity: 0.75,
              marginBottom: "0.5rem",
            }}
          >
            OpenBase — Dokumentacja Operatora
          </p>
          <h1
            style={{
              fontSize: "2rem",
              lineHeight: 1.2,
              marginBottom: "0.75rem",
            }}
          >
            Przewodnik krok po kroku: zamówienia, pakowanie i etykiety 100x150
            mm
          </h1>
          <p style={{ lineHeight: 1.6, opacity: 0.85 }}>
            Krótka instrukcja codziennej pracy w konsoli OpenBase dla małego
            sklepu (jeden magazyn MAIN, obsługa Allegro, pobrania COD, druk
            termiczny i zwroty).
          </p>
        </header>

        <nav
          aria-label="Spis treści przewodnika"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.75rem",
            maxWidth: "760px",
          }}
        >
          {GUIDE_SECTIONS.map((section) => (
            <a
              key={section.id}
              href={`#${section.id}`}
              className={styles.secondary}
              style={{
                padding: "0.5rem 0.9rem",
                borderRadius: "9999px",
                border: "1px solid currentColor",
                fontSize: "0.875rem",
                textDecoration: "none",
              }}
            >
              {section.title}
            </a>
          ))}
        </nav>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: "2rem",
            maxWidth: "760px",
          }}
        >
          {GUIDE_SECTIONS.map((section) => (
            <section
              key={section.id}
              id={section.id}
              style={{
                padding: "1.5rem",
                borderRadius: "0.75rem",
                border: "1px solid rgba(128, 128, 128, 0.25)",
              }}
            >
              <h2 style={{ fontSize: "1.25rem", marginBottom: "0.5rem" }}>
                {section.title}
              </h2>
              <p
                style={{ lineHeight: 1.6, opacity: 0.85, marginBottom: "1rem" }}
              >
                {section.summary}
              </p>
              <ol
                style={{
                  paddingLeft: "1.25rem",
                  display: "flex",
                  flexDirection: "column",
                  gap: "0.5rem",
                  lineHeight: 1.6,
                }}
              >
                {section.steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </section>
          ))}
        </div>
      </main>
      <footer className={styles.footer}>
        <span>OpenBase — Self-Hosted OMS &amp; Shipping Console</span>
      </footer>
    </div>
  );
}
