import { createElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import {
  VISTORIA_REPORT_HEIGHT,
  VISTORIA_REPORT_WIDTH,
  VistoriaSummaryReportPage,
  type VistoriaSummaryReportModel,
} from "./VistoriaSummaryReport";

function pngBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(Error("Não foi possível gerar a imagem."))),
      "image/png",
    );
  });
}

function download(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

function splitIntoPages(sandbox: HTMLElement) {
  const body = sandbox.querySelector<HTMLElement>("[data-vistoria-report-body]")!;
  const elements = [...body.querySelectorAll<HTMLElement>("[data-vistoria-report-block]")];
  const available = Math.floor(body.getBoundingClientRect().height) - 2;
  const pages: { start: number; end: number }[] = [];
  let start = 0;
  let used = 0;
  elements.forEach((element, index) => {
    const item = element
      .querySelector("[data-vistoria-report-item]")!
      .getBoundingClientRect().height;
    const heading =
      element.querySelector("[data-vistoria-report-heading]")?.getBoundingClientRect().height ?? 0;
    const sameSection =
      index > start && elements[index - 1]?.dataset["section"] === element.dataset["section"];
    let height = item + (sameSection ? 0 : heading);
    if (index > start && used + height > available) {
      pages.push({ start, end: index });
      start = index;
      used = 0;
      height = item + heading;
    }
    if (height > available) throw Error("Um bloco do relatório não coube na página.");
    used += height;
  });
  if (elements.length) pages.push({ start, end: elements.length });
  return pages;
}

/** Returns true only when the PNG pages were packaged in a ZIP. */
export async function downloadVistoriaSummary(
  model: VistoriaSummaryReportModel,
  periodKey: string,
  format: "pdf" | "png",
) {
  const { toCanvas } = await import("html-to-image");
  const name = `TechNET-Vistoria-Supervisores-${periodKey}`;
  const sandbox = document.createElement("div");
  sandbox.setAttribute("aria-hidden", "true");
  Object.assign(sandbox.style, {
    position: "fixed",
    top: "0",
    left: "-1500px",
    width: `${VISTORIA_REPORT_WIDTH}px`,
    pointerEvents: "none",
  });
  document.body.appendChild(sandbox);
  const root = createRoot(sandbox);
  const loadLogo = () =>
    Promise.all(Array.from(sandbox.querySelectorAll("img"), (img) => img.decode()));
  try {
    flushSync(() => root.render(createElement(VistoriaSummaryReportPage, { model })));
    await loadLogo();
    const pages = splitIntoPages(sandbox);
    const render = async (index: number, pixelRatio: number) => {
      flushSync(() =>
        root.render(
          createElement(VistoriaSummaryReportPage, {
            model,
            range: pages[index]!,
            page: index + 1,
            pages: pages.length,
          }),
        ),
      );
      await loadLogo();
      return toCanvas(sandbox.querySelector<HTMLElement>("[data-vistoria-report-page]")!, {
        pixelRatio,
        skipFonts: true,
        backgroundColor: "#ffffff",
      });
    };

    if (format === "pdf") {
      const { PDFDocument, PageSizes } = await import("pdf-lib");
      const pdf = await PDFDocument.create();
      pdf.setAuthor("TechNET");
      pdf.setTitle(`Relatório de Vistoria Supervisores · ${model.periodLabel}`);
      const [width, height] = PageSizes.A4;
      for (let index = 0; index < pages.length; index++) {
        const canvas = await render(index, 2);
        const image = await pdf.embedPng(await (await pngBlob(canvas)).arrayBuffer());
        canvas.width = canvas.height = 0;
        const page = pdf.addPage([width, height]);
        page.drawImage(image, { x: 0, y: 0, width, height });
      }
      download(
        new Blob([Uint8Array.from(await pdf.save())], { type: "application/pdf" }),
        `${name}.pdf`,
      );
      return false;
    }

    const gap = 10;
    const height = pages.length * VISTORIA_REPORT_HEIGHT + (pages.length - 1) * gap;
    const ratio = Math.min(1.8, 9000 / height);
    if (ratio >= 1) {
      const output = document.createElement("canvas");
      output.width = Math.floor(VISTORIA_REPORT_WIDTH * ratio);
      output.height = Math.floor(height * ratio);
      const context = output.getContext("2d");
      if (!context) throw Error("A exportação de imagem não está disponível neste navegador.");
      context.fillStyle = "#dce3ea";
      context.fillRect(0, 0, output.width, output.height);
      for (let index = 0; index < pages.length; index++) {
        const image = await render(index, ratio);
        const y = Math.floor(index * (VISTORIA_REPORT_HEIGHT + gap) * ratio);
        context.drawImage(image, 0, y, output.width, image.height);
        image.width = image.height = 0;
      }
      download(await pngBlob(output), `${name}.png`);
      return false;
    }

    const { zipSync } = await import("fflate");
    const files: Record<string, Uint8Array> = {};
    for (let index = 0; index < pages.length; index++) {
      const image = await render(index, 1.6);
      const page = String(index + 1).padStart(2, "0");
      files[`${name}-${page}.png`] = new Uint8Array(await (await pngBlob(image)).arrayBuffer());
      image.width = image.height = 0;
    }
    download(
      new Blob([Uint8Array.from(zipSync(files, { level: 0 }))], { type: "application/zip" }),
      `${name}.zip`,
    );
    return true;
  } finally {
    root.unmount();
    sandbox.remove();
  }
}
