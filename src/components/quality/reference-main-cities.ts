import { isQualityMainCity } from "@/lib/quality-city";

/** Restrict shortcuts, never the city records used by the 'Todas' view. */
export function referenceCityShortcuts(
  cities: readonly string[],
  mainOnly: boolean,
): readonly string[] {
  return mainOnly ? cities.filter(isQualityMainCity) : cities;
}

export function createReferenceMainCitiesButton(
  document: Document,
  buttonClass: string,
  enabled: boolean,
  toggle: (enabled: boolean) => void,
) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = buttonClass;
  button.setAttribute("data-main-cities-toggle", "");
  button.textContent = "Só cidades principais";
  button.title =
    "Oculta os atalhos das outras cidades. A opção Todas continua incluindo todas as cidades.";
  let pressed = enabled;
  const update = () => {
    button.classList.toggle("on", pressed);
    button.setAttribute("aria-pressed", String(pressed));
  };
  update();
  button.onclick = () => {
    pressed = !pressed;
    update();
    toggle(pressed);
  };
  return button;
}

export function appendReferenceMainCitiesToggle(
  strip: HTMLElement,
  buttonClass: string,
  enabled: boolean,
  toggle: (enabled: boolean) => void,
  focusRoot = strip,
) {
  strip.classList.toggle("main-city-shortcuts", enabled);
  const button = createReferenceMainCitiesButton(
    strip.ownerDocument,
    buttonClass,
    enabled,
    (next) => {
      toggle(next);
      focusRoot
        .querySelector<HTMLButtonElement>("[data-main-cities-toggle]")
        ?.focus({ preventScroll: true });
    },
  );
  const all = strip.querySelector('button[data-city=""], button[data-gg-city=""]');
  if (all) all.after(button);
  else strip.append(button);
}
