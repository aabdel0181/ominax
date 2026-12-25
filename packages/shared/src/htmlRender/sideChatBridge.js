import { GET_TEXT_METHOD, SELECTION_CHANGED_METHOD } from "./protocol.ts";

// OminaX: answers the whole-picture Ask with the page text. Selection reports here are for
// released OminaX clients; current ones read selections from selection.js and these only as ready.
export function listenForSideChat() {
  let pointerDown = false;
  let timer;
  let lastText = "";

  function report(clear) {
    clearTimeout(timer);
    const selection = window.getSelection();
    const text = !clear && selection ? selection.toString().trim() : "";
    const rect =
      text && selection.rangeCount
        ? selection.getRangeAt(0).getBoundingClientRect()
        : { x: 0, y: 0 };
    lastText = text;
    window.parent.postMessage(
      {
        jsonrpc: "2.0",
        method: SELECTION_CHANGED_METHOD,
        params: { text, rect: { x: rect.x, y: rect.y } },
      },
      "*",
    );
  }

  function reportSoon() {
    clearTimeout(timer);
    timer = setTimeout(() => {
      const selection = window.getSelection();
      if (
        selection &&
        !selection.isCollapsed &&
        !pointerDown &&
        selection.toString().trim() !== lastText
      )
        report();
    }, 100);
  }

  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!event.isTrusted) return;
      pointerDown = true;
      clearTimeout(timer);
    },
    true,
  );
  document.addEventListener(
    "pointerup",
    (event) => {
      if (event.isTrusted) pointerDown = false;
    },
    true,
  );
  document.addEventListener(
    "pointercancel",
    (event) => {
      if (event.isTrusted) pointerDown = false;
    },
    true,
  );
  document.addEventListener("mouseup", (event) => {
    if (event.isTrusted) report();
  });
  document.addEventListener("keyup", (event) => {
    if (!event.isTrusted) return;
    if (event.key === "Escape") {
      window.getSelection()?.removeAllRanges();
      report(true);
    } else report();
  });
  document.addEventListener("touchend", (event) => {
    if (event.isTrusted) report();
  });
  document.addEventListener("touchcancel", (event) => {
    if (event.isTrusted) report();
  });
  window.addEventListener("scroll", () => report(true), true);
  document.addEventListener("selectionchange", () => {
    const selection = window.getSelection();
    if (!selection || selection.isCollapsed) report();
    else if (!pointerDown) reportSoon();
  });
  window.addEventListener("message", (event) => {
    const data = event.data;
    if (
      event.source === window.parent &&
      data?.jsonrpc === "2.0" &&
      data.method === GET_TEXT_METHOD &&
      typeof data.id === "string"
    ) {
      window.parent.postMessage(
        {
          jsonrpc: "2.0",
          id: data.id,
          result: { text: document.body ? document.body.innerText : "" },
        },
        "*",
      );
    }
  });
  window.addEventListener("load", () => report(true));
}
