type LoginPeriodRow = {
  login: string;
  name: string;
  monthVal: number;
  month: { n: number };
};

const loginOrder = new Intl.Collator("pt-BR", { numeric: true });

export function rankQQLogins<T extends LoginPeriodRow>(rows: readonly T[]) {
  return rows
    .filter(
      (row) =>
        row.login.trim() &&
        row.login.trim().toLowerCase() !== "(sem login)" &&
        row.month.n > 0 &&
        Number.isFinite(row.monthVal),
    )
    .map((row) => ({ row, percent: (row.monthVal * 100).toFixed(2) }))
    .sort(
      (a, b) =>
        Number(a.percent) - Number(b.percent) ||
        b.row.month.n - a.row.month.n ||
        loginOrder.compare(a.row.login, b.row.login),
    )
    .map(({ row }) => row);
}

export const qqLoginMatrixHeading = `<div class="qq-login-matrix-heading">
  <h3>LOGINS | EVOLUÇÃO DIÁRIA NO PERÍODO</h3>
  <button type="button" id="qqLoginRanking" aria-haspopup="dialog" aria-controls="catModal">
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 6h12M8 12h9M8 18h6M4 6h.01M4 12h.01M4 18h.01"/></svg>
    Ranking por login
  </button>
</div>`;

const escape = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!,
  );

export function createQQLoginRanking(doc: Document) {
  let opener: HTMLElement | null = null;
  const modal = doc.getElementById("catModal")!;
  const title = doc.getElementById("catModalTitle")!;
  const subtitle = doc.getElementById("catModalSub")!;
  const body = doc.getElementById("catModalBody")!;
  const close = doc.getElementById("catModalClose")!;

  doc.addEventListener("keydown", (event) => {
    if (!opener || event.key !== "Tab" || !modal.classList.contains("on")) return;
    const controls = [
      ...modal.querySelectorAll<HTMLElement>("button:not(:disabled), [tabindex='0']"),
    ];
    const first = controls[0],
      last = controls.at(-1);
    const target = doc.activeElement;
    if (event.shiftKey ? target === first : target === last) {
      event.preventDefault();
      (event.shiftKey ? last : first)?.focus();
    }
  });

  function bind<T extends LoginPeriodRow>(
    rows: readonly T[],
    scope: {
      front: string;
      indicator: string;
      context: string;
      rate: (value: number) => string;
      affected: (row: T) => string;
    },
    openOrders: (row: T, back: () => void) => void,
  ) {
    const button = doc.getElementById("qqLoginRanking");
    if (!button) return;

    button.onclick = () => {
      opener = button;
      const ranked = rankQQLogins(rows);
      const render = (focusIndex = -1, scrollTop = 0) => {
        title.textContent = `Ranking de logins · ${scope.indicator} ${scope.front}`;
        subtitle.textContent = `${scope.context} · ${ranked.length} ${ranked.length === 1 ? "login" : "logins"}`;
        body.innerHTML = `<p class="qq-ranking-note">Menor percentual do período primeiro.</p>
          ${
            ranked.length
              ? `<div class="qq-ranking-scroll"><table class="qq-ranking-table" aria-label="Ranking por percentual do período">
            <thead><tr><th scope="col">Técnico / login</th><th scope="col" aria-sort="ascending">Período</th><th scope="col">Afetadas</th><th scope="col">O.S.</th></tr></thead>
            <tbody>${ranked
              .map(
                (row, index) => `<tr data-qq-ranking-row="${index}">
              <td><button type="button" class="qq-ranking-person" aria-label="Ver O.S. de ${escape(row.login)} no período">
                <span>${escape(row.name || row.login)}</span>${row.name && row.name !== row.login ? `<small>${escape(row.login)}</small>` : ""}
              </button></td>
              <td class="qq-ranking-rate">${escape(scope.rate(row.monthVal))}</td>
              <td>${escape(scope.affected(row))}</td><td>${row.month.n.toLocaleString("pt-BR")}</td>
            </tr>`,
              )
              .join("")}</tbody></table></div>`
              : '<div class="modal-empty">Nenhum login com O.S. no recorte atual.</div>'
          }`;
        modal.classList.add("on");
        modal.setAttribute("aria-hidden", "false");
        doc.body.style.overflow = "hidden";
        body.scrollTop = 0;
        const scroll = body.querySelector<HTMLElement>(".qq-ranking-scroll");
        if (scroll) scroll.scrollTop = scrollTop;
        const entries = [...body.querySelectorAll<HTMLTableRowElement>("[data-qq-ranking-row]")];
        entries.forEach((entry, index) => {
          entry.onclick = () => {
            const top = scroll?.scrollTop ?? 0;
            openOrders(ranked[index]!, () => render(index, top));
            body.scrollTop = 0;
            body.querySelector<HTMLButtonElement>("#qqBackCategory")?.focus();
          };
        });
        (entries[focusIndex]?.querySelector("button") ?? close).focus({ preventScroll: true });
      };
      render();
    };
  }

  return {
    bind,
    isOpen: () => opener !== null && modal.classList.contains("on"),
    restoreFocus() {
      const trigger = opener;
      opener = null;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    },
  };
}
