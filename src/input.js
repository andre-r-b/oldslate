// Client input → Chromium. Validation is a pure function so it can be tested
// without a browser; nothing reaches Playwright before it has passed.

export const KEYS = ["Enter", "Tab", "Shift+Tab", "Backspace", "Delete", "Escape", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"];
export const MAX_TEXT = 500;
const MAX_SCROLL = 5000;

export class InputError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

function fraction(value, name) {
  const n = Number(value);
  if (value === undefined || value === null || value === "" || !Number.isFinite(n) || n < 0 || n > 1) {
    throw new InputError(`${name} must be a number between 0 and 1`);
  }
  return n;
}

function delta(value) {
  const n = Number(value) || 0;
  return Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, Math.round(n)));
}

// Returns a normalised command or throws InputError.
export function parseInput(body) {
  const type = body && body.type;
  switch (type) {
    case "tap":
      return { type, x: fraction(body.x, "x"), y: fraction(body.y, "y") };
    case "scroll":
      return { type, x: fraction(body.x, "x"), y: fraction(body.y, "y"), dx: delta(body.dx), dy: delta(body.dy) };
    case "edit": {
      // Live typing: the client sends how its box changed since the last
      // request, as "delete this many characters, then type this".
      const back = Number(body.back || 0);
      const text = body.text === undefined ? "" : body.text;
      if (!Number.isInteger(back) || back < 0 || back > MAX_TEXT) throw new InputError(`back must be an integer 0..${MAX_TEXT}`);
      if (typeof text !== "string") throw new InputError("text must be a string");
      if (text.length > MAX_TEXT) throw new InputError(`text is limited to ${MAX_TEXT} characters`);
      if (!back && !text) throw new InputError("edit must delete or type something");
      return { type, back, text };
    }
    case "key":
      if (!KEYS.includes(body.key)) throw new InputError("unsupported key");
      return { type, key: body.key };
    default:
      throw new InputError("unknown input type");
  }
}

// Runs inside the page: what has focus, looking through open shadow roots
// (Home Assistant and most web-component apps keep their inputs there).
function describeFocus() {
  let el = document.activeElement;
  while (el && el.shadowRoot && el.shadowRoot.activeElement) el = el.shadowRoot.activeElement;
  if (!el) return null;
  const tag = el.tagName;
  const kind = String(el.getAttribute("type") || "text").toLowerCase();
  const nonText = ["button", "checkbox", "radio", "submit", "reset", "file", "image", "range", "color", "hidden"];
  const editable = el.isContentEditable || tag === "TEXTAREA" || (tag === "INPUT" && !nonText.includes(kind));
  return editable ? { password: tag === "INPUT" && kind === "password" } : null;
}

// Coordinates arrive as fractions of the frame, so they stay correct whatever
// size the client draws it at.
export async function applyInput(page, viewport, cmd) {
  const px = (fx, fy) => [fx * viewport.width, fy * viewport.height];

  if (cmd.type === "tap") {
    const [x, y] = px(cmd.x, cmd.y);
    await page.mouse.click(x, y);
    return focusState(page);
  }
  if (cmd.type === "scroll") {
    // Wheel events go to whatever is under the pointer; moving it to the
    // finger makes inner scroll containers scroll, not just the document.
    const [x, y] = px(cmd.x, cmd.y);
    await page.mouse.move(x, y);
    await page.mouse.wheel(cmd.dx, cmd.dy);
    return {};
  }
  if (cmd.type === "edit") {
    for (let i = 0; i < cmd.back; i++) await page.keyboard.press("Backspace");
    if (cmd.text) await page.keyboard.type(cmd.text, { delay: 10 });
    return {};
  }
  // Tab can move focus into a password field: report focus like a tap does,
  // so the client masks its typing box before the password is typed.
  await page.keyboard.press(cmd.key);
  return focusState(page);
}

async function focusState(page) {
  const focus = await page.evaluate(describeFocus).catch(() => null);
  return { editable: Boolean(focus), password: Boolean(focus && focus.password) };
}
