import type { BrowserPurchaseItem } from "@lares/adapter-kit";
import type { CDPSession, Page } from "playwright-core";
import {
  PURCHASE_AMBIGUOUS,
  PURCHASE_CHANGED,
  PURCHASE_REFUSED,
} from "./installed-browser.prompt.js";

/** Card frames of the payment providers the computer image knows (page_secrets.py). */
const PAYMENT_FRAMES =
  /^https:\/\/(?:js\.stripe\.com|assets\.braintreegateway\.com|checkout\.pci\.shopifyinc\.com|checkoutshopper-live(?:-(?:us|au|apse|in|nea))?\.adyen\.com)(?:\/|$)/;
export const isPaymentFrame = (url: string) => PAYMENT_FRAMES.test(url);

const CHECK_DEADLINE_MS = 8_000;
const FRAME_ELEMENTS = new Set(["IFRAME", "FRAME", "OBJECT", "EMBED"]);
const WORLD = "lares-purchase";

interface FoundPurchase {
  reason: string;
  label: string;
  amount: string;
  amountFrom?: string;
  total?: string;
  items?: BrowserPurchaseItem[];
}
/** The answer when the page could not be read: the press is refused rather than allowed. */
const UNREADABLE: FoundPurchase = { reason: "unreadable", label: "", amount: "" };

/**
 * The page script that tells a click that pays from any other, out of the computer image's own
 * helper, so both browsers ask the person about the same clicks.
 */
export function purchaseScript(pageBrowserHelper: string): string {
  const found = /^PURCHASE_HELPERS = r"""\r?\n([\s\S]*?)\r?\n"""/m.exec(pageBrowserHelper)?.[1];
  if (!found) throw new Error("The purchase check is missing from the page browser helper");
  return found;
}

/** For a question whose failure is itself the answer: the frame or element is not there. */
export function attempt<T>(asked: Promise<T>): Promise<T | null> {
  return asked.then(
    (value) => value,
    () => null,
  );
}

type World = { session: CDPSession; context: number };
type Answer = {
  purchase?: FoundPurchase | null;
  frames?: boolean;
  inFrame?: boolean;
  offscreen?: boolean;
  scroll?: [number, number];
};
type Verdict = { buy: FoundPurchase } | "none" | "unknown";

/** Runs in worlds of its own, so the page can neither hide a button nor answer for the check. */
export class PurchaseCheck {
  private readonly sessions: CDPSession[] = [];
  private readonly until = Date.now() + CHECK_DEADLINE_MS;

  constructor(
    private readonly page: Page,
    private readonly script: string,
  ) {}

  /** What a click at this spot of the visible page would buy. */
  async click(box: { x: number; y: number; width: number; height: number } | null) {
    try {
      const top = await this.world(await this.open(this.page));
      const verdict = box
        ? await this.at(top, box.x + box.width / 2, box.y + box.height / 2, 0).catch(
            () => "unknown" as const,
          )
        : "unknown";
      if (verdict === "none") return null;
      return verdict === "unknown" ? await this.shown(top) : verdict.buy;
    } catch {
      return UNREADABLE;
    } finally {
      await Promise.allSettled(this.sessions.map((session) => session.detach()));
    }
  }

  private async open(target: Parameters<ReturnType<Page["context"]>["newCDPSession"]>[0]) {
    const session = await this.page.context().newCDPSession(target);
    this.sessions.push(session);
    return session;
  }

  private async world(session: CDPSession, frameId?: string): Promise<World> {
    const id = frameId ?? (await session.send("Page.getFrameTree")).frameTree.frame.id;
    const { executionContextId } = await session.send("Page.createIsolatedWorld", {
      frameId: id,
      worldName: WORLD,
    });
    return { session, context: executionContextId };
  }

  private async ask(world: World, call: string): Promise<Answer> {
    if (Date.now() > this.until) throw new Error("The purchase check ran out of time");
    const { result, exceptionDetails } = await world.session.send("Runtime.evaluate", {
      expression: `${this.script}, window.__laresPurchase.${call}`,
      contextId: world.context,
      returnByValue: true,
      timeout: 2_000,
    });
    if (exceptionDetails || !result.value || typeof result.value !== "object")
      throw new Error("The page did not answer the purchase check");
    return result.value as Answer;
  }

  /** Asked again as a payment page when the page shows a payment provider's card frame. */
  private async askWithFrames(world: World, call: (frame: boolean) => string) {
    const answer = await this.ask(world, call(false));
    if (answer.purchase || !answer.frames || !(await this.showsPaymentFrame())) return answer;
    return this.ask(world, call(true));
  }

  private async showsPaymentFrame(): Promise<boolean> {
    for (const frame of this.page.frames()) {
      if (!isPaymentFrame(frame.url())) continue;
      const owner = await attempt(frame.frameElement());
      if (!owner || (await owner.isVisible().catch(() => true))) return true;
    }
    return false;
  }

  private async at(world: World, x: number, y: number, depth: number): Promise<Verdict> {
    const answer = await this.askWithFrames(world, (frame) => `purchaseAt(${x}, ${y}, ${frame})`);
    if (answer.offscreen) return "unknown";
    if (answer.purchase) return { buy: answer.purchase };
    if (!answer.inFrame) return "none";
    if (depth >= 3) return "unknown";
    const { session } = world;
    const [left, top] = answer.scroll ?? [0, 0];
    const hit = await session.send("DOM.getNodeForLocation", {
      x: Math.round(x + left),
      y: Math.round(y + top),
      includeUserAgentShadowDOM: true,
    });
    const { node } = await session.send("DOM.describeNode", { backendNodeId: hit.backendNodeId });
    if (!FRAME_ELEMENTS.has(node.nodeName.toUpperCase())) {
      // A frame of this process: the browser found the element inside it.
      const inner = await this.world(session, hit.frameId);
      await this.ask(inner, "paymentPage(false, false)");
      const { object } = await session.send("DOM.resolveNode", {
        backendNodeId: hit.backendNodeId,
        executionContextId: inner.context,
      });
      const { result } = await session.send("Runtime.callFunctionOn", {
        objectId: object.objectId,
        returnByValue: true,
        functionDeclaration:
          "function () { return window.__laresPurchase.purchaseOfNode(this, false); }",
      });
      // Nothing paying in the frame itself: the page around it may still be the checkout.
      return result.value ? { buy: result.value as FoundPurchase } : "unknown";
    }
    for (const child of await this.frameSessions()) {
      const id = (await child.send("Page.getFrameTree")).frameTree.frame.id;
      const owner = await attempt(session.send("DOM.getFrameOwner", { frameId: id }));
      if (owner?.backendNodeId !== hit.backendNodeId) continue;
      const { model } = await session.send("DOM.getBoxModel", { backendNodeId: hit.backendNodeId });
      return this.at(
        await this.world(child, id),
        x - model.content[0]!,
        y - model.content[1]!,
        depth + 1,
      );
    }
    return "unknown";
  }

  /** A session for each frame that runs in a process of its own. */
  private async frameSessions(): Promise<CDPSession[]> {
    const found: CDPSession[] = [];
    for (const frame of this.page.frames().slice(1, 32)) {
      // A frame of the page's own process has no session: the page's reads it.
      const session = await attempt(this.open(frame));
      if (session) found.push(session);
    }
    return found;
  }

  /** Without a spot to look at: a payment the page or any of its frames shows. */
  private async shown(top: World): Promise<FoundPurchase | null> {
    const own = await this.askWithFrames(top, (frame) => `paymentPage(${frame}, false)`);
    if (own.purchase) return own.purchase;
    type Tree = { frame: { id: string }; childFrames?: Tree[] };
    const ids = (tree: Tree): string[] =>
      (tree.childFrames ?? []).flatMap((child) => [child.frame.id, ...ids(child)]);
    const frames = ids((await top.session.send("Page.getFrameTree")).frameTree).map(
      (id) => () => this.world(top.session, id),
    );
    for (const session of await this.frameSessions()) frames.push(() => this.world(session));
    for (const world of frames.slice(0, 32)) {
      const inside = await world()
        .then((found) => this.ask(found, "paymentPage(false, false)"))
        .catch((error: unknown) => {
          if (Date.now() > this.until) throw error;
          return null;
        });
      if (inside?.purchase) return inside.purchase;
    }
    return null;
  }
}

const INVISIBLE =
  /[\u{E0000}-\u{E007F}\u200B-\u200F\u2060-\u2064\u202A-\u202E\u2066-\u2069\uFEFF]/gu;
const shownText = (text: unknown) =>
  String(text ?? "")
    .replace(INVISIBLE, "")
    .replace(/\s+/g, " ")
    .trim();

/** Why a click that buys is not made: only on the person's word, for this site, as they saw it. */
export function purchaseRefusal(
  step: { approved?: boolean; site?: string; label?: string; amount?: string; total?: string },
  site: string,
  buying: FoundPurchase | null,
): string | undefined {
  if (!buying) return undefined;
  if (buying.reason === UNREADABLE.reason) return PURCHASE_REFUSED;
  if (buying.amount === "?" || buying.total === "?") return PURCHASE_AMBIGUOUS;
  if (step.approved !== true || step.site !== site) return PURCHASE_REFUSED;
  const changed = (["label", "amount", "total"] as const).some(
    (key) => step[key] !== undefined && shownText(step[key]) !== shownText(buying[key]),
  );
  return changed ? PURCHASE_CHANGED : undefined;
}
