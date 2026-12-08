/* global document, Event, customElements, setTimeout */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import "./widget.js";

describe("PromptRails ecommerce widget", () => {
  beforeEach(() => {
    const storage = () => {
      const values = new Map();
      return {
        clear: () => values.clear(),
        getItem: (key) => values.get(key) ?? null,
        removeItem: (key) => values.delete(key),
        setItem: (key, value) => values.set(key, String(value)),
      };
    };
    vi.stubGlobal("localStorage", storage());
    vi.stubGlobal("sessionStorage", storage());
    document.body.innerHTML = "";
    document.documentElement.style.overflow = "";
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ products: [] }),
      }),
    );
  });

  it("registers an isolated and brand-configurable custom element", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("brand", "Acme");
    widget.setAttribute("assistant-name", "Acme Alışveriş Asistanı");
    widget.setAttribute("assistant-mark", "A");
    widget.setAttribute("quick-prompts", '["Yeni gelenler","1000 TL altı"]');
    document.body.appendChild(widget);

    expect(widget.shadowRoot).not.toBeNull();
    expect(widget.shadowRoot?.querySelector(".launcher-mark")?.textContent).toBe("A");
    expect(widget.shadowRoot?.querySelector("section")?.getAttribute("aria-label")).toBe(
      "Acme Alışveriş Asistanı",
    );
    expect(widget.shadowRoot?.querySelectorAll(".quick.initial button")).toHaveLength(2);
  });

  it("emits promptrails:quick-prompt with the label when a configured prompt is clicked", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("quick-prompts", '["Yeni gelenler","1000 TL altı"]');
    document.body.appendChild(widget);
    const listener = vi.fn();
    widget.addEventListener("promptrails:quick-prompt", listener);

    widget.shadowRoot.querySelectorAll(".quick.initial button")[0].click();

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({ detail: { promptLabel: "Yeni gelenler" } }),
    );
  });

  it("requires explicit legal consent and persists the accepted version", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("workspace-id", "legal-workspace");
    widget.setAttribute("agent-id", "legal-agent");
    widget.setAttribute("legal-notice", "Devam ederek aydınlatma metnini kabul edersin.");
    widget.setAttribute("legal-url", "https://shop.example.com/privacy");
    widget.setAttribute("legal-link-label", "Aydınlatma metni");
    widget.setAttribute("legal-accept-label", "Kabul et");
    widget.setAttribute("legal-consent-version", "2026-08");
    document.body.appendChild(widget);

    expect(widget.shadowRoot?.querySelector(".composer")).toBeNull();
    expect(widget.shadowRoot?.querySelector(".accept-legal")?.textContent).toBe("Kabul et");
    widget.shadowRoot?.querySelector(".accept-legal")?.click();

    expect(widget.shadowRoot?.querySelector(".composer")).not.toBeNull();
    expect(
      globalThis.localStorage.getItem(
        "promptrails-shop-widget:legal-workspace:legal-agent:legal-consent:2026-08",
      ),
    ).toContain('"version":"2026-08"');
  });

  it("keeps quick prompts out of the panel until the legal notice is accepted", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("workspace-id", "consent-workspace");
    widget.setAttribute("agent-id", "consent-agent");
    widget.setAttribute("legal-notice", "Sohbeti başlatmak için {{link}} okuyup kabul edin.");
    widget.setAttribute("legal-url", "https://shop.example.com/privacy");
    widget.setAttribute("legal-link-label", "Aydınlatma Metni'ni");
    widget.setAttribute("quick-prompts", '["Kadın","Erkek"]');
    document.body.appendChild(widget);
    const root = widget.shadowRoot;

    expect(root?.querySelector(".quick.initial")).toBeNull();
    expect(root?.querySelector(".composer")).toBeNull();
    expect(root?.querySelector(".legal-consent a")?.getAttribute("href")).toBe(
      "https://shop.example.com/privacy",
    );

    root?.querySelector(".accept-legal")?.click();

    expect(root?.querySelectorAll(".quick.initial button")).toHaveLength(2);
    expect(root?.querySelector(".composer textarea")).not.toBeNull();
  });

  it("does not send a message before the legal notice is accepted", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("legal-notice", "Sohbeti başlatmak için {{link}} okuyup kabul edin.");
    widget.setAttribute("legal-url", "https://shop.example.com/privacy");
    document.body.appendChild(widget);
    const fetchMock = vi.mocked(globalThis.fetch);
    fetchMock.mockClear();

    await widget.send("Kadın");

    expect(widget.messages).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("can show a passive legal notice without blocking the composer", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("legal-notice", "Devam ederek {{link}} okuduğunu onaylıyorsun.");
    widget.setAttribute("legal-url", "https://shop.example.com/privacy");
    widget.setAttribute("legal-link-label", "Gizlilik Politikası");
    widget.setAttribute("legal-consent-required", "false");
    widget.setAttribute("ai-disclaimer", "Yanıtlar yapay zekâ tarafından oluşturulur.");
    document.body.appendChild(widget);

    expect(widget.shadowRoot?.querySelector(".composer")).not.toBeNull();
    expect(widget.shadowRoot?.querySelector(".accept-legal")).toBeNull();
    expect(widget.shadowRoot?.querySelector(".legal-summary a")?.textContent).toBe(
      "Gizlilik Politikası",
    );
    expect(widget.shadowRoot?.querySelector(".legal-summary")?.textContent).toContain(
      "Devam ederek Gizlilik Politikası okuduğunu onaylıyorsun.",
    );
    expect(widget.shadowRoot?.querySelector(".legal-summary")?.textContent).toContain(
      "· Yanıtlar yapay zekâ tarafından oluşturulur.",
    );
    expect(widget.shadowRoot?.querySelectorAll(".legal-summary")).toHaveLength(1);
  });

  it("supports a message-style greeting and message launcher icon", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("greeting", "Sana uygun parçaları birlikte bulalım.");
    widget.setAttribute("greeting-mode", "message");
    widget.setAttribute("launcher-icon", "message");
    document.body.appendChild(widget);

    expect(widget.shadowRoot?.querySelector(".welcome-message p")?.textContent).toBe(
      "Sana uygun parçaları birlikte bulalım.",
    );
    expect(widget.shadowRoot?.querySelector(".launcher i svg")).not.toBeNull();
  });

  it("can render a minimal launcher without a mark or subtitle", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("launcher-title", "SUUD ASİSTAN");
    widget.setAttribute("launcher-icon", "message");
    widget.setAttribute("show-launcher-mark", "false");
    widget.setAttribute("show-launcher-subtitle", "false");
    document.body.appendChild(widget);

    expect(widget.shadowRoot?.querySelector(".launcher strong")?.textContent).toBe("SUUD ASİSTAN");
    expect(widget.shadowRoot?.querySelector(".launcher-mark")).toBeNull();
    expect(widget.shadowRoot?.querySelector(".launcher small")).toBeNull();
    expect(widget.shadowRoot?.querySelector(".launcher i svg")).not.toBeNull();
  });

  it("keeps summary product cards compact and opens options from a plus button", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-card-mode", "summary");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Öneri",
        products: [
          {
            id: "product-1",
            slug: "elbise",
            name: "Elbise",
            price: 100,
            sizes: ["36", "38"],
            colors: ["Siyah"],
            canAdd: true,
          },
        ],
      },
    ];
    widget.paintMessages();

    expect(widget.shadowRoot?.querySelector(".variants")).toBeNull();
    expect(widget.shadowRoot?.querySelector("[data-add]")).toBeNull();
    expect(widget.shadowRoot?.querySelector("[data-view]")).not.toBeNull();
    expect(
      widget.shadowRoot?.querySelector(".recommendations-list")?.classList.contains("is-summary"),
    ).toBe(true);
    expect(widget.shadowRoot?.querySelector(".recommendation-actions")).toBeNull();
    widget.shadowRoot?.querySelector("[data-cart-drawer-open]")?.click();
    expect(widget.shadowRoot?.querySelector(".cart-drawer")?.hidden).toBe(false);
    expect(widget.shadowRoot?.querySelector(".cart-drawer [data-add]")).not.toBeNull();
  });

  it("marks long product titles for responsive storefront typography", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-card-mode", "summary");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Öneri",
        products: [
          { id: "product-1", name: "Siyah Amora Kontrast Detaylı Uzun Elbise", price: 100 },
        ],
      },
    ];
    widget.paintMessages();

    expect(
      widget.shadowRoot?.querySelector(".recommendation")?.classList.contains("has-long-title"),
    ).toBe(true);
  });

  it("selects an in-stock variant in the product drawer before emitting cart-add", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-card-mode", "summary");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const answer = widget.normalizeAnswer({
      output: {
        message: "Öneri",
        products: [
          {
            id: "product-1",
            name: "Elbise",
            price: 100,
            variants: [
              { id: "variant-s", size: "S", color: "Siyah", stock: 2 },
              { id: "variant-m", size: "M", color: "Siyah", stock: 1 },
            ],
          },
        ],
      },
    });
    widget.messages = [{ role: "assistant", ...answer }];
    const listener = vi.fn();
    widget.addEventListener("promptrails:cart-add", listener);
    widget.paintMessages();

    widget.shadowRoot.querySelector("[data-cart-drawer-open]").click();
    widget.shadowRoot.querySelector('[data-drawer-option="size"][data-option-value="M"]').click();
    widget.shadowRoot.querySelector(".cart-drawer [data-add]").click();

    expect(listener.mock.calls[0][0].detail).toMatchObject({
      productId: "product-1",
      variantId: "variant-m",
      size: "M",
      color: "Siyah",
      quantity: 1,
      viaDrawer: true,
    });
  });

  it("reports the card's add click as cart-intent before the drawer takes a variant", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-card-mode", "summary");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Öneri",
        products: [{ id: "product-1", slug: "elbise", name: "Elbise", price: 100 }],
      },
    ];
    const intent = vi.fn();
    const add = vi.fn();
    window.addEventListener("promptrails:cart-intent", intent);
    window.addEventListener("promptrails:cart-add", add);
    widget.paintMessages();

    widget.shadowRoot.querySelector("[data-cart-drawer-open]").click();
    window.removeEventListener("promptrails:cart-intent", intent);
    window.removeEventListener("promptrails:cart-add", add);

    expect(intent).toHaveBeenCalledTimes(1);
    expect(intent.mock.calls[0][0].detail).toEqual({
      productId: "product-1",
      slug: "elbise",
      name: "Elbise",
    });
    expect(add).not.toHaveBeenCalled();
  });

  it("does not render a plus or cart action for out-of-stock products", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-card-mode", "summary");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const answer = widget.normalizeAnswer({
      output: {
        message: "Öneri",
        products: [
          {
            id: "product-1",
            name: "Elbise",
            price: 100,
            variants: [{ id: "variant-s", size: "S", color: "Siyah", stock: 0 }],
          },
        ],
      },
    });
    widget.messages = [{ role: "assistant", ...answer }];
    widget.paintMessages();

    expect(answer.products[0].inStock).toBe(false);
    expect(widget.shadowRoot.querySelector("[data-cart-drawer-open]")).toBeNull();
    expect(widget.shadowRoot.querySelector("[data-add]")).toBeNull();
  });

  it("adds accessible carousel controls when more than one summary product is shown", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-card-mode", "summary");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Öneriler",
        products: [
          { id: "product-1", slug: "elbise", name: "Elbise", price: 100 },
          { id: "product-2", slug: "ceket", name: "Ceket", price: 200 },
        ],
      },
    ];
    widget.paintMessages();

    const controls = widget.shadowRoot?.querySelectorAll("[data-carousel-step]");
    expect(widget.shadowRoot?.querySelector(".recommendations-carousel")).not.toBeNull();
    expect(controls).toHaveLength(2);
    expect(controls?.[0].getAttribute("aria-label")).toBe("Önceki ürünler");
    expect(controls?.[1].getAttribute("aria-label")).toBe("Sonraki ürünler");
  });

  it("locks background scrolling and avoids opening the keyboard on mobile", async () => {
    vi.stubGlobal("matchMedia", vi.fn().mockReturnValue({ matches: true }));
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    const input = widget.shadowRoot.querySelector("textarea");
    const focus = vi.spyOn(input, "focus");

    widget.open();
    await Promise.resolve();

    expect(document.documentElement.style.overflow).toBe("hidden");
    expect(focus).not.toHaveBeenCalled();

    widget.close();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("preserves inline theme CSS after legal consent rerenders the shell", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("workspace-id", "themed-workspace");
    widget.setAttribute("agent-id", "themed-agent");
    widget.setAttribute("theme-css", ".quick button { border-radius: 0; }");
    widget.setAttribute("legal-notice", "Devam etmek için kabul et.");
    widget.setAttribute("legal-url", "https://shop.example.com/privacy");
    document.body.appendChild(widget);

    expect(
      widget.shadowRoot?.querySelector("style[data-promptrails-theme]")?.textContent,
    ).toContain("border-radius: 0");

    widget.shadowRoot?.querySelector(".accept-legal")?.click();

    expect(widget.shadowRoot?.querySelector(".composer")).not.toBeNull();
    expect(
      widget.shadowRoot?.querySelector("style[data-promptrails-theme]")?.textContent,
    ).toContain("border-radius: 0");
  });

  it("renders color swatches and can hide quantity selection", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("color-picker", "swatches");
    widget.setAttribute("show-quantity", "false");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Öneri",
        products: [{ id: "product-1", name: "Elbise", price: 100, colors: ["Siyah", "Bordo"] }],
      },
    ];
    widget.paintMessages();

    const swatches = widget.shadowRoot?.querySelectorAll("[data-color-value]");
    expect(swatches).toHaveLength(2);
    expect(widget.shadowRoot?.querySelector('[data-variant="quantity"]')).toBeNull();
    swatches?.[1].click();
    expect(widget.selectedVariants["product-1"].color).toBe("Bordo");
    expect(swatches?.[1].getAttribute("aria-pressed")).toBe("true");
  });

  it("renders feedback controls with line icons instead of emoji", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("api-url", "https://api.example.com");
    widget.setAttribute("agent-id", "agent-1");
    widget.setAttribute("api-key", "browser-key");
    document.body.appendChild(widget);
    widget.messages = [{ role: "assistant", text: "Yanıt", executionId: "execution-1" }];
    widget.paintMessages();

    expect(widget.shadowRoot?.querySelectorAll(".feedback button svg")).toHaveLength(2);
    expect(widget.shadowRoot?.querySelector(".feedback")?.textContent).not.toMatch(/[👍👎]/u);
  });

  it("asks for an opt-in session rating before closing and emits it once", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Size nasıl yardımcı olabilirim?" }];
    widget.paintMessages();
    widget.open();

    const closeListener = vi.fn();
    const ratingListener = vi.fn();
    widget.addEventListener("promptrails:close", closeListener);
    widget.addEventListener("promptrails:session-rating", ratingListener);
    widget.shadowRoot?.querySelector(".close")?.click();

    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(false);
    expect(widget.shadowRoot?.querySelector(".panel")?.classList.contains("is-open")).toBe(true);
    expect(closeListener).not.toHaveBeenCalled();

    widget.shadowRoot?.querySelector('[data-session-rating="5"]')?.click();

    expect(ratingListener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771", score: 5 },
      }),
    );
    expect(closeListener).toHaveBeenCalledOnce();
    expect(widget.shadowRoot?.querySelector(".panel")?.classList.contains("is-open")).toBe(false);

    widget.open();
    widget.shadowRoot?.querySelector(".close")?.click();
    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);
    expect(closeListener).toHaveBeenCalledTimes(2);
  });

  it("localizes the session-rating dialog when the reply language switches", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("locale", "tr-TR");
    widget.setAttribute("conversation-localization", "true");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    Object.defineProperty(widget, "configured", { value: true });
    widget.messages = [
      { role: "user", text: "Do you ship internationally?" },
      { role: "assistant", text: "Yes, we ship worldwide.", presentationLocale: "en-US" },
    ];
    widget.paintMessages();

    const rating = widget.shadowRoot.querySelector(".session-rating");
    expect(rating.querySelector("h2").textContent).toBe("How was your chat experience?");
    expect(rating.querySelector("p").textContent).toBe("Rate from 1 to 5");
    expect(rating.querySelector(".session-rating-skip").textContent).toBe("Skip");
    expect(rating.querySelector(".session-rating-options").getAttribute("aria-label")).toBe(
      "Rate from 1 to 5",
    );
  });

  it("does not ask for a session rating without a completed assistant response", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.open();

    widget.shadowRoot?.querySelector(".close")?.click();

    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);
    expect(widget.shadowRoot?.querySelector(".panel")?.classList.contains("is-open")).toBe(false);
  });

  it("does not ask for a rating when the only assistant reply is a local error", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.askPromptRails = vi.fn().mockRejectedValue(new Error("Agent could not respond."));
    widget.open();

    await widget.send("Merhaba");

    // The failed turn leaves a role:"assistant" error bubble, but it is not a
    // completed response — closing must not consume the session's one rating.
    expect(widget.messages.some((m) => m.role === "assistant" && m.error)).toBe(true);
    expect(widget.shouldRequestSessionRating()).toBe(false);
    widget.shadowRoot?.querySelector(".close")?.click();
    expect(widget.ratingVisible).toBe(false);
    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);

    // A later successful turn is a real response: the session is still unrated.
    widget.askPromptRails = vi
      .fn()
      .mockResolvedValue({ text: "Buyurun", products: [], quickReplies: [] });
    await widget.send("tekrar");
    expect(widget.shouldRequestSessionRating()).toBe(true);
  });

  it("warms the remote runtime when the assistant opens", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    const prepare = vi.fn().mockResolvedValue(undefined);
    widget.runtime = { prepare };

    widget.open();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(prepare).toHaveBeenCalledOnce();
  });

  it("renders streamed content into one final assistant message", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.ready = true;
    widget.hydrationPromise = Promise.resolve();
    widget.runtime = {
      sessionId: "3L0X2OkNphRITFyLIMDDQfSK771",
      async *sendMessageStream() {
        yield { type: "execution", executionId: "exec-1" };
        yield { type: "content", content: "İki " };
        yield { type: "content", content: "seçenek buldum." };
        yield { type: "done", output: { message: "İki seçenek buldum." } };
      },
    };

    await widget.send("Ceket öner");

    const assistants = widget.messages.filter((message) => message.role === "assistant");
    expect(assistants).toHaveLength(1);
    expect(assistants[0]).toMatchObject({
      text: "İki seçenek buldum.",
      executionId: "exec-1",
    });
  });

  it("waits for credential-driven hydration before adding a new turn", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.ready = true;
    let finishInitialization;
    let finishHydration;
    const initialization = new Promise((resolve) => {
      finishInitialization = resolve;
    });
    const hydration = new Promise((resolve) => {
      finishHydration = resolve;
    });
    widget.initializationPromise = initialization;
    widget.runtime = {
      sessionId: "3L0X2OkNphRITFyLIMDDQfSK771",
      async *sendMessageStream() {
        yield { type: "done", output: { message: "Yeni cevap" } };
      },
    };

    const sending = widget.send("Yeni soru");
    widget.hydrationPromise = hydration;
    finishInitialization();
    await Promise.resolve();
    expect(widget.messages).toHaveLength(0);
    finishHydration();
    await sending;

    expect(widget.messages.map((message) => message.text)).toEqual(["Yeni soru", "Yeni cevap"]);
  });

  it("does not activate a rating when an already closed widget is closed again", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];

    widget.close();

    expect(widget.ratingVisible).toBe(false);
    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);
  });

  it("still asks once when browser storage is unavailable", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.sessionRatingStorage = () => null;
    widget.open();

    widget.close();

    expect(widget.ratingVisible).toBe(true);
  });

  it("restores rating focus after an attribute-driven shell render", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();
    await new Promise((resolve) => requestAnimationFrame(resolve));

    widget.setAttribute("locale", "en");
    await new Promise((resolve) => requestAnimationFrame(resolve));

    expect(widget.shadowRoot?.activeElement?.getAttribute("data-session-rating")).toBe("1");
  });

  it("traps Tab inside a visible rating when focus is outside after a render", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();
    widget.setAttribute("locale", "en");
    const event = new KeyboardEvent("keydown", {
      key: "Tab",
      bubbles: true,
      cancelable: true,
    });

    window.dispatchEvent(event);

    expect(event.defaultPrevented).toBe(true);
    expect(widget.shadowRoot?.activeElement).toBe(widget.shadowRoot?.querySelector(".close"));
  });

  it("clears an active rating when the feature is disabled", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();

    widget.setAttribute("session-rating-enabled", "false");

    expect(widget.ratingVisible).toBe(false);
    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);
  });

  it("keeps the visible close control usable while a rating is open", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();

    expect(widget.shadowRoot?.querySelector("header")?.hasAttribute("inert")).toBe(false);
    expect(widget.shadowRoot?.querySelector(".new-chat")?.hasAttribute("inert")).toBe(true);
    widget.shadowRoot?.querySelector(".close")?.click();

    expect(widget.ratingVisible).toBe(false);
    expect(widget.shadowRoot?.querySelector(".panel")?.classList.contains("is-open")).toBe(false);
  });

  it("emits only one rating for a persisted session shared by two widgets", () => {
    const sessionId = "3L0X2OkNphRITFyLIMDDQfSK771";
    const widgets = [0, 1].map(() => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("session-rating-enabled", "true");
      document.body.appendChild(widget);
      widget.runtime = { sessionId };
      widget.messages = [{ role: "assistant", text: "Yanıt" }];
      widget.open();
      widget.close();
      return widget;
    });
    const listeners = widgets.map(() => vi.fn());
    widgets.forEach((widget, index) =>
      widget.addEventListener("promptrails:session-rating", listeners[index]),
    );

    widgets[0].shadowRoot?.querySelector('[data-session-rating="5"]')?.click();
    widgets[1].shadowRoot?.querySelector('[data-session-rating="4"]')?.click();

    expect(listeners[0]).toHaveBeenCalledOnce();
    expect(listeners[1]).not.toHaveBeenCalled();
    expect(widgets[1].ratingVisible).toBe(false);
  });

  it("remembers a persisted session rating across widget instances", () => {
    const sessionId = "3L0X2OkNphRITFyLIMDDQfSK771";
    const first = document.createElement("promptrails-shop-assistant");
    first.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(first);
    first.runtime = { sessionId };
    first.messages = [{ role: "assistant", text: "Yanıt" }];
    first.open();
    first.close();
    first.shadowRoot?.querySelector('[data-session-rating="5"]')?.click();
    first.remove();
    globalThis.sessionStorage.clear();

    const resumed = document.createElement("promptrails-shop-assistant");
    resumed.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(resumed);
    resumed.runtime = { sessionId };
    resumed.messages = [{ role: "assistant", text: "Yanıt" }];
    resumed.open();
    resumed.close();

    expect(resumed.ratingVisible).toBe(false);
  });

  it("closes an open product drawer before presenting the session rating", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [
      {
        role: "assistant",
        text: "Yanıt",
        products: [{ id: "product-1", name: "Ürün", sizes: ["S", "M"] }],
      },
    ];
    widget.paintMessages();
    widget.open();
    widget.shadowRoot?.querySelector("[data-cart-drawer-open]")?.click();

    widget.close();

    expect(widget.ratingVisible).toBe(true);
    expect(widget.cartDrawerProductId).toBe("");
    expect(widget.shadowRoot?.querySelector(".cart-drawer")?.hidden).toBe(true);
  });

  it("dismisses an active rating when close is requested again", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();

    widget.close();
    widget.open();

    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);
    expect(widget.ratingVisible).toBe(false);
  });

  it("preserves the active rating across shell rerenders", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();

    widget.setAttribute("locale", "en");

    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(false);
    expect(widget.shadowRoot?.querySelector(".conversation")?.hasAttribute("inert")).toBe(true);
  });

  it("clears an active rating before starting a new session", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = {
      sessionId: "3L0X2OkNphRITFyLIMDDQfSK771",
      newSession: vi.fn(async () => {
        widget.runtime.sessionId = "3L0X2OkNphRITFyLIMDDQfSK772";
      }),
    };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();

    await widget.newSession();

    expect(widget.ratingVisible).toBe(false);
    expect(widget.shadowRoot?.querySelector(".session-rating")?.hidden).toBe(true);
    expect(widget.shadowRoot?.querySelector(".conversation")?.hasAttribute("inert")).toBe(false);
  });

  it("traps rating keyboard focus across the prompt and its close control", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("session-rating-enabled", "true");
    document.body.appendChild(widget);
    widget.runtime = { sessionId: "3L0X2OkNphRITFyLIMDDQfSK771" };
    widget.messages = [{ role: "assistant", text: "Yanıt" }];
    widget.open();
    widget.close();
    const first = widget.shadowRoot?.querySelector(".close");
    const last = widget.shadowRoot?.querySelector(".session-rating-skip");
    last?.focus();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));

    expect(widget.shadowRoot?.activeElement).toBe(first);

    window.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", shiftKey: true, bubbles: true }),
    );

    expect(widget.shadowRoot?.activeElement).toBe(last);
  });

  it("positions the mobile rating below the safe-area-aware header", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);

    expect(widget.compactStyles()).toContain(
      ".session-rating { inset: calc(60px + env(safe-area-inset-top)) 0 0; }",
    );
  });

  it("drops persisted state without a valid activity timestamp", () => {
    const storageKey = "promptrails-shop-widget:workspace-1:agent-1";
    globalThis.localStorage.setItem(
      storageKey,
      JSON.stringify({ chatId: "a".repeat(27), resumeToken: "r".repeat(32), messages: [] }),
    );

    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("workspace-id", "workspace-1");
    widget.setAttribute("agent-id", "agent-1");
    document.body.appendChild(widget);

    expect(globalThis.localStorage.getItem(storageKey)).toBeNull();
  });

  it("hides the page context envelope when restoring locally persisted messages", () => {
    const storageKey = "promptrails-shop-widget:workspace-1:agent-1";
    globalThis.localStorage.setItem(
      storageKey,
      JSON.stringify({
        chatId: "a".repeat(27),
        resumeToken: "r".repeat(32),
        messages: [
          {
            role: "user",
            text: [
              "<SAYFA_BAGLAMI>",
              '{"baslik":"Sipariş ve Kargo Takibi — MİRA","yol":"/siparis-takip"}',
              "</SAYFA_BAGLAMI>",
              "<MUSTERI_MESAJI>",
              "Siparişim nerede?",
              "</MUSTERI_MESAJI>",
            ].join("\n"),
          },
        ],
        lastActivityAt: Date.now(),
      }),
    );

    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("workspace-id", "workspace-1");
    widget.setAttribute("agent-id", "agent-1");
    document.body.appendChild(widget);

    expect(widget.messages[0].text).toBe("Siparişim nerede?");
    expect(widget.shadowRoot?.querySelector(".message.user p")?.textContent).toBe(
      "Siparişim nerede?",
    );
  });

  it("hides the page context envelope when hydrating messages from the API", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("api-url", "https://api.example.com");
    widget.setAttribute("agent-id", "agent-1");
    widget.setAttribute("api-key", "browser-key");
    document.body.appendChild(widget);
    widget.runtime = {
      hydrate: vi.fn().mockResolvedValue([
        {
          role: "user",
          content: [
            "<SAYFA_BAGLAMI>",
            '{"baslik":"Sipariş ve Kargo Takibi — MİRA","yol":"/siparis-takip"}',
            "</SAYFA_BAGLAMI>",
            "<MUSTERI_MESAJI>",
            "elif@mira.example MIRA-2026-1042",
            "</MUSTERI_MESAJI>",
          ].join("\n"),
        },
      ]),
    };

    await widget.hydrateSession();

    expect(widget.messages[0].text).toBe("elif@mira.example MIRA-2026-1042");
  });

  it("rejects non-http product image protocols", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Öneri",
        products: [
          {
            id: "product-1",
            name: "Ürün",
            category: "Kategori",
            price: 100,
            imageUrl: "javascript:alert(1)",
          },
        ],
      },
    ];
    widget.paintMessages();

    const style = widget.shadowRoot?.querySelector(".recommendation-image")?.getAttribute("style");
    expect(style).not.toContain("javascript:");
  });

  it("turns an allowlisted WhatsApp URL in assistant text into a safe CTA", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("allowed-action-origins", '["https://api.whatsapp.com"]');
    document.body.appendChild(widget);

    const answer = widget.normalizeAnswer({
      output: {
        message:
          "Size yardımcı olalım: https://api.whatsapp.com/send?phone=905421257885&text=Bilgi%20Almak%20%C4%B0stiyorum",
      },
    });
    widget.messages = [{ role: "assistant", ...answer }];
    widget.paintMessages();

    const link = widget.shadowRoot.querySelector("[data-action-url]");
    expect(answer.text).toBe("Size yardımcı olalım:");
    expect(link?.textContent).toContain("WhatsApp'tan yaz");
    expect(link?.getAttribute("href")).toBe(
      "https://api.whatsapp.com/send?phone=905421257885&text=Bilgi%20Almak%20%C4%B0stiyorum",
    );
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps Markdown product links inline instead of duplicating them as standalone actions", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("allowed-action-origins", '["https://shop.example.com"]');
    document.body.appendChild(widget);

    const answer = widget.normalizeAnswer({
      output: {
        message:
          "\u2022 **[Birinci \u00dcr\u00fcn](https://shop.example.com/birinci)**\n\u2022 **[\u0130kinci \u00dcr\u00fcn](https://shop.example.com/ikinci)**\n\u2022 **[\u00dc\u00e7\u00fcnc\u00fc \u00dcr\u00fcn](https://shop.example.com/ucuncu)**\n\u2022 **[D\u00f6rd\u00fcnc\u00fc \u00dcr\u00fcn](https://shop.example.com/dorduncu)**",
      },
    });
    widget.messages = [{ role: "assistant", ...answer }];
    widget.paintMessages();

    expect(answer.actions).toEqual([]);
    expect(answer.text).toContain("[Birinci \u00dcr\u00fcn](https://shop.example.com/birinci)");
    expect(widget.shadowRoot.querySelectorAll(".markdown a")).toHaveLength(4);
    expect(widget.shadowRoot.querySelector("[data-action-url]")).toBeNull();
    expect(widget.shadowRoot.querySelector(".markdown")?.textContent).not.toContain("](");
  });

  it("renders standalone structured open actions only for explicitly allowed origins", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("allowed-action-origins", '["https://help.example.com"]');
    document.body.appendChild(widget);

    const answer = widget.normalizeAnswer({
      output: {
        message: "Destek seçenekleri",
        ui: {
          version: "1",
          resources: [],
          actions: [
            {
              kind: "resource.open",
              label: "Destek",
              payload: { url: "https://help.example.com/contact" },
            },
            {
              kind: "resource.open",
              label: "Blocked",
              payload: { url: "https://evil.example/phish" },
            },
            { kind: "resource.open", label: "Script", payload: { url: "javascript:alert(1)" } },
          ],
          suggestions: [],
        },
      },
    });

    expect(answer.actions).toEqual([{ url: "https://help.example.com/contact", label: "Destek" }]);
  });

  it("keeps untrusted URLs as inert text instead of creating navigation", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);

    const answer = widget.normalizeAnswer({
      output: { message: "Buraya tıklayın: https://evil.example/phish" },
    });
    widget.messages = [{ role: "assistant", ...answer }];
    widget.paintMessages();

    expect(answer.text).toContain("https://evil.example/phish");
    expect(widget.shadowRoot.querySelector("[data-action-url]")).toBeNull();
  });

  it("renders sanitized products directly from structured responses when explicitly enabled", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    await Promise.resolve();

    const answer = widget.normalizeAnswer({
      output: {
        message: "Size iki seçenek buldum.",
        products: [
          {
            id: "ticimax-42",
            name: "<b>İpek Elbise</b>",
            category: { id: "7", name: "Elbise" },
            url: "https://www.example.com/ipek-elbise",
            images: [{ url: "https://cdn.example.com/ipek-elbise.jpg" }],
            price: { min: 3499, currency: "TRY" },
            variants: [
              { color: "Siyah", size: "S", stock: 2 },
              { color: "Siyah", size: "M", stock: 1 },
            ],
            selected_size: "M",
            selected_color: "Siyah",
            selected_variant_id: "variant-m-black",
            reason: "Davet stilinize uygun.",
          },
        ],
      },
    });

    expect(globalThis.fetch).not.toHaveBeenCalled();
    expect(answer.products).toEqual([
      expect.objectContaining({
        id: "ticimax-42",
        name: "İpek Elbise",
        category: "Elbise",
        url: "https://www.example.com/ipek-elbise",
        imageUrl: "https://cdn.example.com/ipek-elbise.jpg",
        price: 3499,
        sizes: ["S", "M"],
        colors: ["Siyah"],
        selectedSize: "M",
        selectedColor: "Siyah",
        variantId: "variant-m-black",
      }),
    ]);
  });

  it("keeps implicit cart actions opt-in and requires a selected variant", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const response = {
      output: { message: "Bir seçenek buldum." },
      ui: {
        version: "1",
        resources: [
          {
            id: "ticimax-42",
            kind: "product",
            attributes: {
              name: "İpek Elbise",
              price: 3499,
              selected_variant_id: "variant-m-black",
              selected_size: "M",
              selected_color: "Siyah",
              in_stock: true,
            },
          },
        ],
        actions: [
          {
            kind: "resource.open",
            resource_id: "ticimax-42",
            label: "İncele",
            payload: { url: "https://www.example.com/ipek-elbise" },
          },
        ],
        suggestions: [],
      },
    };

    expect(widget.normalizeAnswer(response).products[0].canAdd).toBe(false);

    widget.setAttribute("implicit-cart-action", "true");
    expect(widget.normalizeAnswer(response).products[0]).toMatchObject({
      canAdd: true,
      variantId: "variant-m-black",
    });

    delete response.ui.resources[0].attributes.in_stock;
    expect(widget.normalizeAnswer(response).products[0].canAdd).toBe(false);

    response.ui.resources[0].attributes.in_stock = true;
    response.ui.resources[0].attributes.selected_variant_id = "";
    expect(widget.normalizeAnswer(response).products[0].canAdd).toBe(false);
  });

  it("offers only the selected options when the response has no per-option variants", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const attributes = {
      name: "İpek Elbise",
      price: 3499,
      selected_variant_id: 4696,
      sizes: ["36", "38", "40"],
      colors: ["Siyah", "Kırmızı"],
      selected_size: "38",
      selected_color: "Siyah",
    };
    const answer = (overrides) =>
      widget.normalizeAnswer({
        output: { message: "Bir seçenek buldum." },
        ui: {
          version: "1",
          resources: [
            { id: "ticimax-42", kind: "product", attributes: { ...attributes, ...overrides } },
          ],
          actions: [{ kind: "cart.add", resource_id: "ticimax-42", payload: {} }],
          suggestions: [],
        },
      }).products[0];

    expect(answer()).toMatchObject({
      variantId: "4696",
      sizes: ["38"],
      colors: ["Siyah"],
    });
    // A selected variant whose options are not named cannot be shown as a
    // choice, but a single listed option is still the one being added.
    expect(
      answer({ selected_size: undefined, colors: ["Siyah"], selected_color: undefined }),
    ).toMatchObject({ sizes: [], colors: ["Siyah"] });
    // Per-option variants keep the full choice.
    expect(
      answer({
        variants: [
          { id: "v-36", size: "36", color: "Siyah" },
          { id: "v-38", size: "38", color: "Siyah" },
        ],
      }).sizes,
    ).toEqual(["36", "38"]);
  });

  it("preselects validated response variants and uses them for cart events", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Pick",
        products: [
          {
            id: "product-38",
            slug: "black-dress",
            name: "Black Dress",
            category: "Dresses",
            price: 100,
            sizes: ["34", "36", "38", "40"],
            colors: ["Black", "Red"],
            selectedSize: "38",
            selectedColor: "Red",
            variantId: "variant-38-red",
            canAdd: true,
          },
        ],
      },
    ];
    const listener = vi.fn();
    widget.addEventListener("promptrails:cart-add", listener);

    widget.paintMessages();

    const selects = widget.shadowRoot.querySelectorAll("[data-variant]");
    expect(selects[0].value).toBe("38");
    expect(selects[1].value).toBe("Red");
    widget.shadowRoot.querySelector("[data-add]").click();
    expect(listener.mock.calls[0][0].detail).toMatchObject({
      productId: "product-38",
      variantId: "variant-38-red",
      size: "38",
      color: "Red",
      quantity: 1,
    });
  });

  it("renders compare-at pricing, linked titles, and locks single variant options", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const answer = widget.normalizeAnswer({
      output: {
        message: "Pick",
        products: [
          {
            id: "discounted-product",
            slug: "discounted-dress",
            name: "Discounted Dress",
            category: "Dresses",
            price: 1200,
            sizes: ["38"],
            colors: ["Black"],
            attributes: { compare_at_price: 1500 },
            can_view: true,
          },
        ],
      },
    });
    widget.messages = [
      {
        role: "assistant",
        text: answer.message,
        products: answer.products,
      },
    ];

    widget.paintMessages();

    expect(widget.shadowRoot?.querySelector(".product-title")?.textContent).toBe(
      "Discounted Dress",
    );
    expect(widget.shadowRoot?.querySelector(".price del")?.textContent).toContain("1.500");
    expect(widget.shadowRoot?.querySelectorAll(".variant-locked")).toHaveLength(2);
    expect(
      widget.shadowRoot?.querySelectorAll('[data-variant="size"], [data-variant="color"]'),
    ).toHaveLength(0);
  });

  it("preserves the cart comparison and shows the independent multi-buy offer below it", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const answer = widget.normalizeAnswer({
      output: { message: "Pick" },
      ui: {
        version: "1",
        resources: [
          {
            id: "promoted-wallet",
            kind: "product",
            attributes: {
              name: "Taba Kadın Deri Cüzdan",
              price: 3990,
              promotions: [
                {
                  label: "Sepette %10 İndirim",
                  condition: "cart",
                  discounted_price: 3591,
                },
                {
                  label: "Daha düşük olmayan çoklu teklif",
                  condition: "multi_buy",
                  discounted_price: 3800,
                },
                {
                  label: "2. Ürüne %30 İndirim",
                  condition: "multi_buy",
                  discounted_price: 2793,
                },
              ],
            },
          },
        ],
        actions: [],
        suggestions: [],
      },
    });
    widget.messages = [{ role: "assistant", text: answer.message, products: answer.products }];

    widget.paintMessages();

    expect(widget.shadowRoot?.querySelector(".promotion-label")?.textContent).toBe(
      "Sepette %10 İndirim",
    );
    expect(widget.shadowRoot?.querySelector(".price del")?.textContent).toContain("3.990");
    expect(widget.shadowRoot?.querySelector(".price strong")?.textContent).toContain("3.591");
    const multiBuy = widget.shadowRoot?.querySelector(".multi-buy-promotion");
    expect(multiBuy?.querySelector("span")?.textContent).toBe("Çoklu alım · 2. Ürüne %30 İndirim");
    expect(multiBuy?.querySelector("strong")?.textContent).toContain("2.793");
    expect(multiBuy?.previousElementSibling?.className).toBe("price");
  });

  it.each([
    {
      display: "storefront",
      compareAt: 3450,
      oldPrice: "3.450,00 TL",
      price: "2.750,00 TL",
      cart: "2.337,50 TL",
    },
    {
      display: "storefront",
      compareAt: 0,
      oldPrice: null,
      price: "2.750,00 TL",
      cart: "2.337,50 TL",
    },
    {
      display: "storefront",
      compareAt: 2600,
      oldPrice: null,
      price: "2.750,00 TL",
      cart: "2.337,50 TL",
    },
    { display: null, compareAt: 3450, oldPrice: "₺2.750", price: "₺2.338", cart: null },
  ])(
    "renders the comparison and cart price with mode $display and reference $compareAt",
    ({ display, compareAt, oldPrice, price, cart }) => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("product-source", "response");
      widget.setAttribute("product-card-mode", "summary");
      if (display) widget.setAttribute("product-price-display", display);
      document.body.appendChild(widget);
      const answer = widget.normalizeAnswer({
        output: { message: "Pick" },
        ui: {
          version: "1",
          resources: [
            {
              id: "jacket",
              kind: "product",
              attributes: {
                name: "Siyah Blazer Ceket",
                price: 2750,
                compare_at_price: compareAt,
                promotions: [
                  { label: "Sepette", condition: "cart", discounted_price: 2337.5 },
                  {
                    label: "2 ve üzeri sepette",
                    condition: "multi_buy",
                    discounted_price: 1925.25,
                  },
                ],
              },
            },
          ],
          actions: [],
          suggestions: [],
        },
      });
      widget.messages = [{ role: "assistant", text: answer.message, products: answer.products }];
      widget.paintMessages();

      const root = widget.shadowRoot;
      expect(root.querySelector(".price del")?.textContent ?? null).toBe(oldPrice);
      expect(root.querySelector(".price strong")?.textContent).toBe(price);
      expect(root.querySelector(".cart-promotion strong")?.textContent ?? null).toBe(cart);
      expect(root.querySelector(".cart-promotion span")?.textContent ?? null).toBe(
        cart ? "Sepette" : null,
      );
      expect(root.querySelector(".promotion-label")?.textContent ?? null).toBe(
        cart ? null : "Sepette",
      );
      expect(root.querySelector(".multi-buy-promotion strong")?.textContent).toContain("1.925,25");
      expect(root.querySelector(".multi-buy-promotion span")?.textContent).toBe(
        display ? "2 ve üzeri sepette" : "Çoklu alım · 2 ve üzeri sepette",
      );
      expect(
        root
          .querySelector(".cart-promotion")
          ?.previousElementSibling?.classList.contains("price") ?? false,
      ).toBe(Boolean(cart));
    },
  );

  it.each(["summary", "commerce"])(
    "localizes opted-in %s replies and preserves product identity",
    (mode) => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("conversation-localization", "true");
      widget.setAttribute("product-price-display", "storefront");
      widget.setAttribute("product-card-mode", mode);
      widget.setAttribute("locale", "tr-TR");
      document.body.appendChild(widget);
      Object.defineProperty(widget, "configured", { value: true });
      const product = {
        id: "4300",
        name: "Siyah Mia",
        category: "Phone Bag",
        price: 1000,
        sellingPrice: 1000,
        inStock: true,
        addLabel: "Sepete Ekle",
        sizes: ["M"],
        colors: ["Siyah"],
        multiBuyPromotion: { label: "2 ve üzeri %20 indirim", discountedPrice: 800 },
      };
      widget.messages = [
        {
          role: "assistant",
          text: "Bu ürün stokta, aşağıda görebilirsin.",
          executionId: "tr",
          products: [product],
        },
        {
          role: "assistant",
          text: "Here is a product you can find in our store.",
          executionId: "en",
          products: [product],
        },
      ];
      widget.paintMessages();

      const [tr, en] = widget.shadowRoot.querySelectorAll(".messages .assistant");
      expect(tr.querySelector(".recommendation-copy small").textContent).toBe("Telefon Çantası");
      expect(tr.querySelector(".feedback").textContent).toContain("Bu öneri yardımcı oldu mu?");
      expect(en.querySelector(".recommendation-copy small").textContent).toBe("Phone Bag");
      expect(en.querySelector(".feedback").textContent).toContain("Was this helpful?");
      expect(en.querySelector('[data-feedback="-1"]').getAttribute("aria-label")).toBe(
        "Not helpful",
      );
      if (mode === "summary") {
        expect(en.querySelector("[data-cart-drawer-open]").getAttribute("aria-label")).toBe(
          "Siyah Mia Add to cart",
        );
        expect(en.querySelector("[data-cart-drawer-open]").dataset.cartDrawerOpen).toBe("4300");
      } else {
        expect(en.querySelector("[data-add]").textContent).toBe("Add to cart");
        expect(en.querySelector("[data-add]").dataset.add).toBe("4300");
        expect(
          [...en.querySelectorAll(".variants label span")].map((node) => node.textContent),
        ).toEqual(["Size", "Color", "Quantity"]);
        expect(tr.querySelector(".variants label span").textContent).toBe("Beden");
      }
      expect(en.querySelector(".multi-buy-promotion span").textContent).toBe(
        "20% off when buying 2 or more",
      );
      expect(widget.shadowRoot.querySelector(".composer label")?.textContent).toBe("Your message");
      expect(widget.shadowRoot.querySelector(".composer textarea")?.placeholder).toBe(
        "How can I help?",
      );
      expect(widget.shadowRoot.querySelector("footer")?.textContent).toContain(
        "Powered by PromptRails",
      );
    },
  );

  it.each(["IN STOCK?", "What is my order status?"])(
    "keeps English for %s and localizes unlabeled actions",
    (firstQuestion) => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("locale", "tr-TR");
      widget.setAttribute("conversation-localization", "true");
      widget.setAttribute("allowed-action-origins", '["https://wa.me"]');
      document.body.appendChild(widget);
      Object.defineProperty(widget, "configured", { value: true });
      const answer = widget.normalizeAnswer({
        output: { message: "Yes, we ship internationally. https://wa.me/123" },
        executionId: "test",
      });
      widget.messages = [
        { role: "user", text: firstQuestion },
        { role: "assistant", text: "OK." },
        { role: "user", text: "When?" },
        { role: "assistant", ...answer },
        { role: "user", text: "OK" },
        { role: "assistant", text: "OK." },
      ];
      widget.paintMessages();
      const replies = [...widget.shadowRoot.querySelectorAll(".messages .assistant")];
      expect(replies.map((reply) => reply.lang)).toEqual(["en-US", "en-US", "en-US"]);
      expect(replies[1].querySelector(".message-actions a").textContent).toContain(
        "Message on WhatsApp",
      );
    },
  );

  it("keeps a quantity qualifier when the storefront campaign copy is ambiguous", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("locale", "en-US");
    widget.setAttribute("product-price-display", "storefront");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Here is an offer.",
        products: [
          {
            id: "offer",
            name: "Bag",
            price: 1000,
            compareAt: 1250,
            multiBuyPromotion: { label: "Extra 20% off", discountedPrice: 800 },
          },
        ],
      },
    ];
    widget.paintMessages();
    expect(widget.shadowRoot.querySelector(".multi-buy-promotion span").textContent).toBe(
      "Multi-buy · Extra 20% off",
    );
    expect(widget.shadowRoot.querySelector(".price strong").textContent).toContain("1,000");
  });

  it.each(["commerce", "summary"])(
    "shows a multi-buy offer separately without changing the selling price in %s cards",
    (mode) => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("product-source", "response");
      widget.setAttribute("product-card-mode", mode);
      document.body.appendChild(widget);
      const answer = widget.normalizeAnswer({
        output: { message: "Pick" },
        ui: {
          version: "1",
          resources: [
            {
              id: "4732",
              kind: "product",
              attributes: {
                name: "Kahverengi Ari Maxi Kaşe Kaban",
                price: 6250,
                promotions: [
                  { label: "Invalid higher price", condition: "multi_buy", discounted_price: 7000 },
                  { label: "Invalid zero price", condition: "multi_buy", discounted_price: 0 },
                  { label: "Invalid boolean", condition: "multi_buy", discounted_price: true },
                  { label: "Invalid array", condition: "multi_buy", discounted_price: [4375] },
                  { label: "", condition: "multi_buy", discounted_price: 4375 },
                  {
                    label: "2 ve üzeri %30 indirim",
                    condition: "multi_buy",
                    discounted_price: "4375.5",
                  },
                ],
              },
            },
          ],
          actions: [],
          suggestions: [],
        },
      });
      widget.messages = [{ role: "assistant", text: answer.message, products: answer.products }];

      widget.paintMessages();

      const root = widget.shadowRoot;
      expect(answer.products[0].price).toBe(6250);
      expect(root?.querySelector(".price strong")?.textContent).toContain("6.250");
      expect(root?.querySelector(".price del")).toBeNull();
      expect(root?.querySelector(".promotion-label")).toBeNull();
      expect(root?.querySelectorAll(".multi-buy-promotion")).toHaveLength(1);
      expect(root?.querySelector(".multi-buy-promotion span")?.textContent).toBe(
        "Çoklu alım · 2 ve üzeri %30 indirim",
      );
      expect(root?.querySelector(".multi-buy-promotion strong")?.textContent).toContain("4.375,5");
    },
  );

  it("does not show an unpriced or non-discounted multi-buy promotion", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const answer = widget.normalizeAnswer({
      output: { message: "Pick" },
      ui: {
        version: "1",
        resources: [
          {
            id: "without-a-valid-offer",
            kind: "product",
            attributes: {
              name: "Product",
              price: 1000,
              promotions: [
                { label: "2. Ürüne indirim", condition: "multi_buy" },
                { label: "2. Ürüne indirim", condition: "multi_buy", discounted_price: 1000 },
              ],
            },
          },
        ],
        actions: [],
        suggestions: [],
      },
    });
    widget.messages = [{ role: "assistant", text: answer.message, products: answer.products }];

    widget.paintMessages();

    expect(widget.shadowRoot?.querySelector(".multi-buy-promotion")).toBeNull();
    expect(widget.shadowRoot?.querySelector(".price strong")?.textContent).toContain("1.000");
  });

  it.each([
    { limit: undefined, expected: 3 },
    { limit: "5", expected: 5 },
    { limit: "9", expected: 3 },
  ])(
    "keeps the default card count unless a valid maximum is configured ($limit)",
    ({ limit, expected }) => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("product-source", "response");
      if (limit !== undefined) widget.setAttribute("max-product-cards", limit);
      document.body.appendChild(widget);
      const answer = widget.normalizeAnswer({
        output: { message: "Pick" },
        ui: {
          version: "1",
          resources: Array.from({ length: 6 }, (_, index) => ({
            id: String(index + 1),
            kind: "product",
            attributes: { name: `Product ${index + 1}`, price: 100 },
          })),
          actions: [],
          suggestions: [],
        },
      });
      widget.messages = [{ role: "assistant", text: answer.message, products: answer.products }];

      widget.paintMessages();

      expect(answer.products.map((product) => product.id)).toEqual(
        Array.from({ length: expected }, (_, index) => String(index + 1)),
      );
      expect(widget.shadowRoot?.querySelectorAll(".recommendation")).toHaveLength(expected);
    },
  );

  it("keeps the promotion label consistent with the displayed old and campaign prices", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const answer = widget.normalizeAnswer({
      output: { message: "" },
      ui: {
        version: "1",
        resources: [
          {
            id: "stacked-discount-jacket",
            kind: "product",
            attributes: {
              name: "Erkek Siyah Kapitone Dikişli Deri Biker Mont",
              price: 22990,
              promotions: [
                {
                  label: "Sepette %30 İndirim",
                  condition: "cart",
                  discounted_price: 14484,
                },
              ],
            },
          },
        ],
        actions: [],
        suggestions: [],
      },
    });
    widget.messages = [{ role: "assistant", text: answer.message, products: answer.products }];

    widget.paintMessages();

    expect(widget.shadowRoot?.querySelector(".promotion-label")?.textContent).toBe(
      "Sepette %37 İndirim",
    );
    expect(widget.shadowRoot?.querySelector(".price del")?.textContent).toContain("22.990");
    expect(widget.shadowRoot?.querySelector(".price strong")?.textContent).toContain("14.484");
  });

  it("does not partially rewrite compound or descriptive promotion percentages", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const labelFor = (label, discountedPrice) =>
      widget.normalizeAnswer({
        output: { message: "" },
        ui: {
          version: "1",
          resources: [
            {
              id: label,
              kind: "product",
              attributes: {
                name: "Campaign product",
                price: 1000,
                promotions: [{ label, condition: "cart", discounted_price: discountedPrice }],
              },
            },
          ],
          actions: [],
          suggestions: [],
        },
      }).products[0].promotionLabel;

    expect(labelFor("Sepette %20 + %10 İndirim", 720)).toBe("Sepette %20 + %10 İndirim");
    expect(labelFor("100% pamuk, sepette %10 indirim", 900)).toBe(
      "100% pamuk, sepette %10 indirim",
    );
    expect(labelFor("100% pamuk, sepette indirim", 900)).toBe("100% pamuk, sepette indirim");
    expect(labelFor("100% cotton — discounted in cart", 900)).toBe(
      "100% cotton — discounted in cart",
    );
    expect(labelFor("Sepette %20 İndirim + 100 TL kupon", 700)).toBe(
      "Sepette %20 İndirim + 100 TL kupon",
    );
  });

  it.each([
    { sellingPrice: 800, listPrice: 1000, cartPrice: 640, label: "Sepette ekstra %20 İndirim" },
    {
      sellingPrice: 20691,
      listPrice: 22990,
      cartPrice: 14483.7,
      label: "Sepette %30 İndirim",
    },
  ])(
    "uses the selling price as the reference for $label",
    ({ sellingPrice, listPrice, cartPrice, label }) => {
      const widget = document.createElement("promptrails-shop-assistant");
      widget.setAttribute("product-source", "response");
      document.body.appendChild(widget);
      const answer = widget.normalizeAnswer({
        output: { message: "" },
        ui: {
          version: "1",
          resources: [
            {
              id: "already-discounted",
              kind: "product",
              attributes: {
                name: "Discounted product",
                price: sellingPrice,
                compare_at_price: listPrice,
                promotions: [
                  {
                    label,
                    condition: "cart",
                    discounted_price: cartPrice,
                  },
                ],
              },
            },
          ],
          actions: [],
          suggestions: [],
        },
      });

      expect(answer.products[0]).toMatchObject({
        price: cartPrice,
        compareAt: sellingPrice,
        promotionLabel: label,
      });
    },
  );

  it("ignores selected variants that are not in the allowlisted options", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);

    const answer = widget.normalizeAnswer({
      output: {
        message: "Pick",
        products: [
          {
            id: "product-1",
            name: "Dress",
            sizes: ["34", "36"],
            colors: ["Black"],
            selected_size: "38",
            selected_color: "Red",
          },
        ],
      },
    });

    expect(answer.products[0]).toEqual(
      expect.objectContaining({
        selectedSize: "",
        selectedColor: "",
      }),
    );
  });

  it("emits the allowlisted response product URL without requiring a browser catalog", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Pick",
        products: [
          {
            id: "product-1",
            slug: "dress",
            url: "https://www.example.com/dress",
            name: "Dress",
            category: "Dresses",
            price: 100,
          },
        ],
      },
    ];
    const listener = vi.fn();
    widget.addEventListener("promptrails:product-view", listener);
    widget.paintMessages();

    widget.shadowRoot.querySelector("[data-view]").click();

    expect(listener).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: {
          productId: "product-1",
          slug: "dress",
          url: "https://www.example.com/dress",
          name: "Dress",
        },
      }),
    );
  });

  it("opens the same trusted product from its photo and title", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Pick",
        products: [
          {
            id: "product-1",
            slug: "dress",
            url: "https://www.example.com/dress",
            imageUrl: "https://www.example.com/dress.jpg",
            name: "Dress",
            category: "Dresses",
            price: 100,
          },
        ],
      },
    ];
    const listener = vi.fn();
    widget.addEventListener("promptrails:product-view", listener);
    widget.paintMessages();

    widget.shadowRoot.querySelector(".product-image-link").click();
    widget.shadowRoot.querySelector(".product-title").click();

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        detail: {
          productId: "product-1",
          slug: "dress",
          url: "https://www.example.com/dress",
          name: "Dress",
        },
      }),
    );
  });

  it("announces each recommended product once, with its name, and not again on repaint", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Pick",
        products: [
          { id: "product-1", slug: "dress", name: "Dress", price: 100 },
          { id: "product-2", slug: "coat", name: "Coat", price: 200 },
        ],
      },
    ];
    const listener = vi.fn();
    widget.addEventListener("promptrails:product-recommended", listener);

    widget.paintMessages();
    widget.paintMessages();

    expect(listener).toHaveBeenCalledTimes(2);
    expect(listener).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        detail: { productId: "product-1", slug: "dress", name: "Dress" },
      }),
    );
    expect(listener).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        detail: { productId: "product-2", slug: "coat", name: "Coat" },
      }),
    );
  });

  it("keeps product photo and title styles separate from action buttons", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    const css = `${widget.styles("#111")}${widget.compactStyles()}`;

    expect(css).toContain(".product-image-link{display:block;grid-column:auto;min-height:0");
    expect(css).toContain(".product-title{display:block;width:100%;min-height:0");
    expect(css).toContain(".recommendation-actions button{grid-column:auto;min-height:34px");
    expect(css).not.toContain(".recommendation button{grid-column:1/-1");
  });

  it("keeps structured page context out of the visible user message", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    const sent = [];
    widget.ready = true;
    widget.runtime = {
      async *sendMessageStream(message) {
        sent.push(message);
        yield { type: "done", output: { message: "Yanıt" } };
      },
    };
    widget.contextProvider = () => ({ productId: "product-1" });
    widget.updateContext({ campaign: "summer" });

    await widget.send("S bedeni var mı?");

    expect(sent[0]).toMatchObject({
      content: "S bedeni var mı?",
      context: { productId: "product-1", campaign: "summer" },
    });
    expect(widget.shadowRoot?.querySelector(".message.user p")?.textContent).toBe(
      "S bedeni var mı?",
    );
    expect(widget.shadowRoot?.textContent).not.toContain("productId");
  });

  it("recovers a completed answer from the session when the stream drops", async () => {
    vi.useFakeTimers();
    try {
      const widget = document.createElement("promptrails-shop-assistant");
      document.body.appendChild(widget);
      widget.ready = true;
      const listMessages = vi
        .fn()
        .mockRejectedValueOnce(new Error("Failed to fetch"))
        .mockResolvedValueOnce([{ role: "user", content: "Elbise", executionId: "exec-1" }])
        .mockResolvedValue([
          { role: "user", content: "Elbise", executionId: "exec-1" },
          {
            role: "assistant",
            content: JSON.stringify({ message: "Bu elbiseyi öneriyorum." }),
            executionId: "exec-1",
          },
        ]);
      widget.runtime = {
        async *sendMessageStream() {
          yield { type: "execution", executionId: "exec-1" };
          yield {
            type: "ui",
            ui: { version: "1", suggestions: [{ label: "Başka renk", value: "Başka renk" }] },
          };
          throw Object.assign(new Error("Failed to fetch"), { status: 0 });
        },
        listMessages,
      };

      const sending = widget.send("Elbise");
      await vi.advanceTimersByTimeAsync(10_000);
      await sending;

      expect(listMessages).toHaveBeenCalledTimes(3);
      const answer = widget.messages.at(-1);
      expect(answer.text).toBe("Bu elbiseyi öneriyorum.");
      expect(answer.executionId).toBe("exec-1");
      // The UI the stream delivered before it dropped is kept.
      expect(answer.quickReplies).toEqual([{ label: "Başka renk", value: "Başka renk" }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not wait for an answer when the agent reported an error", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.ready = true;
    const listMessages = vi.fn();
    widget.runtime = {
      async *sendMessageStream() {
        yield { type: "execution", executionId: "exec-1" };
        yield { type: "error", error: "Agent could not respond." };
      },
      listMessages,
    };

    await widget.send("Elbise");

    expect(listMessages).not.toHaveBeenCalled();
    expect(widget.messages.at(-1).text).toContain("ulaşamıyoruz");
  });

  it("gives up recovering an answer that never arrives", async () => {
    vi.useFakeTimers();
    try {
      const widget = document.createElement("promptrails-shop-assistant");
      document.body.appendChild(widget);
      widget.ready = true;
      const listMessages = vi.fn().mockResolvedValue([]);
      widget.runtime = {
        async *sendMessageStream() {
          yield { type: "execution", executionId: "exec-1" };
        },
        listMessages,
      };

      const sending = widget.send("Elbise");
      await vi.advanceTimersByTimeAsync(120_000);
      await sending;

      expect(listMessages).toHaveBeenCalledTimes(29);
      expect(widget.messages.at(-1).text).toContain("ulaşamıyoruz");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops recovering at the deadline even when a request stalls", async () => {
    vi.useFakeTimers();
    try {
      const widget = document.createElement("promptrails-shop-assistant");
      document.body.appendChild(widget);
      widget.ready = true;
      widget.runtime = {
        async *sendMessageStream() {
          yield { type: "execution", executionId: "exec-1" };
        },
        listMessages: vi.fn(() => new Promise(() => {})),
      };

      let settled = false;
      const sending = widget.send("Elbise").then(() => {
        settled = true;
      });
      await vi.advanceTimersByTimeAsync(95_000);
      await sending;

      expect(settled).toBe(true);
      expect(widget.messages.at(-1).text).toContain("ulaşamıyoruz");
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not render a failed run's error row as the answer", async () => {
    vi.useFakeTimers();
    try {
      const widget = document.createElement("promptrails-shop-assistant");
      document.body.appendChild(widget);
      widget.ready = true;
      const listMessages = vi.fn().mockResolvedValue([
        {
          role: "assistant",
          content: "Sorry, I encountered an error processing your request.",
          executionId: "exec-1",
          metadata: { error: true },
        },
      ]);
      widget.runtime = {
        async *sendMessageStream() {
          yield { type: "execution", executionId: "exec-1" };
          throw Object.assign(new Error("Failed to fetch"), { status: 0 });
        },
        listMessages,
      };

      const sending = widget.send("Elbise");
      await vi.advanceTimersByTimeAsync(10_000);
      await sending;

      const answer = widget.messages.at(-1);
      expect(answer.text).toContain("ulaşamıyoruz");
      expect(answer.text).not.toContain("encountered an error");
      // Stopped as soon as the error row appeared, not after the full window.
      expect(listMessages).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores a stale cached option when adding a pinned product", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    widget.messages = [
      {
        role: "assistant",
        text: "Pick",
        products: [
          {
            id: "p-pinned",
            slug: "dress",
            name: "Dress",
            category: "Dresses",
            price: 100,
            sizes: ["38"],
            colors: ["Black"],
            selectedSize: "38",
            selectedColor: "Black",
            variantId: "v-38",
            canAdd: true,
          },
        ],
      },
    ];
    // A size/colour the shopper picked for this id in an earlier render/session.
    widget.selectedVariants = { "p-pinned": { size: "36", color: "Red" } };
    const listener = vi.fn();
    widget.addEventListener("promptrails:cart-add", listener);

    widget.paintMessages();
    widget.shadowRoot.querySelector("[data-add]").click();

    expect(listener.mock.calls[0][0].detail).toMatchObject({
      productId: "p-pinned",
      variantId: "v-38",
      size: "38",
      color: "Black",
    });
  });

  it("keeps the full option list for a product with only a default variant id", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("product-source", "response");
    document.body.appendChild(widget);
    const product = widget.normalizeAnswer({
      output: { message: "Pick" },
      ui: {
        version: "1",
        resources: [
          {
            id: "p",
            kind: "product",
            attributes: {
              name: "Dress",
              price: 100,
              // A default variant id, NOT a selected one: it must not pin options.
              variant_id: 7,
              sizes: ["36", "38", "40"],
              colors: ["Black", "Red"],
            },
          },
        ],
        actions: [],
        suggestions: [],
      },
    }).products[0];

    expect(product.sizes).toEqual(["36", "38", "40"]);
    expect(product.colors).toEqual(["Black", "Red"]);
  });

  it("shows customer-safe tool progress and completion copy", async () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute(
      "tool-labels",
      JSON.stringify({ knowledge_search: "Mağaza rehberinde arıyorum…" }),
    );
    document.body.appendChild(widget);
    widget.ready = true;
    let progressText = "";
    let completedText = "";
    widget.runtime = {
      async *sendMessageStream() {
        yield { type: "tool_start", toolCallId: "call-1", toolName: "knowledge_search" };
        progressText = widget.shadowRoot.querySelector(".typing")?.textContent || "";
        yield { type: "tool_end", toolCallId: "call-1", toolName: "knowledge_search" };
        completedText = widget.shadowRoot.querySelector(".typing")?.textContent || "";
        yield { type: "done", output: { message: "Yanıt" } };
      },
    };

    await widget.send("İade süresi nedir?");

    expect(progressText).toContain("Mağaza rehberinde arıyorum…");
    expect(progressText).not.toContain("knowledge_search");
    expect(completedText).toContain("Bilgileri buldum, yanıtınızı hazırlıyorum…");
  });

  it("uses generic copy for unknown tools without exposing their names", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);

    widget.startToolActivity("call-1", "private_internal_tool");

    const activity = widget.shadowRoot.querySelector(".typing");
    expect(activity?.textContent).toContain("İlgili bilgileri kontrol ediyorum…");
    expect(activity?.textContent).not.toContain("private_internal_tool");
  });

  it("hides elapsed wait time by default", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);

    widget.setTyping(true, "Canlı koleksiyonda arıyorum…");

    expect(widget.shadowRoot.querySelector(".typing")?.hidden).toBe(false);
    expect(widget.shadowRoot.querySelector(".typing time")).toBeNull();
    widget.setTyping(false);
  });

  it("shows an elapsed wait timer only when explicitly enabled", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("show-activity-duration", "true");
    document.body.appendChild(widget);

    widget.setTyping(true, "Canlı koleksiyonda arıyorum…");
    widget.activityStartedAt = Date.now() - 5_000;
    widget.updateActivityElapsed();

    expect(widget.shadowRoot.querySelector(".typing")?.hidden).toBe(false);
    expect(widget.shadowRoot.querySelector(".typing time")?.textContent).toBe("5 sn");
    widget.setTyping(false);
  });

  it("uses the composer border as the textarea focus indicator", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);

    const styles = widget.shadowRoot.querySelector("style")?.textContent || "";
    expect(styles).toContain(".composer:focus-within");
    expect(styles).toContain(".composer textarea:focus-visible { outline: none; }");
    expect(styles).not.toContain("button:focus-visible, textarea:focus-visible");
  });

  it("closes before product navigation and keeps action labels concise", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.catalog = [
      {
        id: "product-1",
        slug: "dress",
        name: "A very long dress name",
        category: "Dresses",
        price: 100,
      },
    ];
    widget.open();
    widget.messages = [
      {
        role: "assistant",
        text: "Pick",
        products: [{ ...widget.catalog[0], canView: true, viewLabel: widget.labels.view }],
      },
    ];
    widget.paintMessages();

    widget.shadowRoot.querySelector(".recommendation-actions [data-view]").click();

    expect(
      widget.shadowRoot.querySelector(".recommendation-actions [data-view]")?.textContent,
    ).toBe("İncele");
    expect(widget.shadowRoot.querySelector(".panel")?.classList.contains("is-open")).toBe(false);
  });

  it("recovers the cart button when the host reports a failure", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.catalog = [
      { id: "product-1", slug: "dress", name: "Dress", category: "Dresses", price: 100 },
    ];
    widget.messages = [
      { role: "assistant", text: "Pick", products: [{ ...widget.catalog[0], canAdd: true }] },
    ];
    widget.paintMessages();

    const button = widget.shadowRoot.querySelector("[data-add]");
    button.click();
    expect(button.textContent).toBe("Ekleniyor…");

    globalThis.dispatchEvent(
      new globalThis.CustomEvent("promptrails:cart-failed", { detail: { productId: "product-1" } }),
    );
    expect(button.textContent).toBe("Sepete ekle");
    expect(button.disabled).toBe(false);
  });

  it("exposes imperative controls, translated labels and CSP nonce", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    widget.setAttribute("locale", "en-US");
    widget.setAttribute("style-nonce", "nonce-123");
    document.body.appendChild(widget);

    widget.open();
    expect(widget.shadowRoot?.querySelector(".panel")?.classList.contains("is-open")).toBe(true);
    expect(widget.shadowRoot?.querySelector(".welcome h2")?.textContent).toBe(
      "Let's find it together.",
    );
    expect(widget.shadowRoot?.querySelector("style")?.getAttribute("nonce")).toBe("nonce-123");
    widget.close();
    expect(widget.shadowRoot?.querySelector(".panel")?.classList.contains("is-open")).toBe(false);
  });

  it("emits selected variant and quantity without executing model data", () => {
    const widget = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(widget);
    widget.catalog = [
      {
        id: "product-1",
        slug: "dress",
        name: "Dress",
        category: "Dresses",
        price: 100,
        sizes: ["S", "M"],
        colors: ["Black", "Red"],
      },
    ];
    widget.messages = [
      { role: "assistant", text: "Pick", products: [{ ...widget.catalog[0], canAdd: true }] },
    ];
    const listener = vi.fn();
    widget.addEventListener("promptrails:cart-add", listener);
    widget.paintMessages();
    const selects = widget.shadowRoot.querySelectorAll("[data-variant]");
    selects[0].value = "M";
    selects[0].dispatchEvent(new Event("change"));
    selects[1].value = "Red";
    selects[1].dispatchEvent(new Event("change"));
    selects[2].value = "2";
    selects[2].dispatchEvent(new Event("change"));
    widget.shadowRoot.querySelector("[data-add]").click();

    expect(listener.mock.calls[0][0].detail).toMatchObject({
      productId: "product-1",
      size: "M",
      color: "Red",
      quantity: 2,
    });
  });
});

/*
 * A host configures this element by writing attributes one after another, and
 * eight of them are runtime-affecting. Before this was guarded, each write
 * tore down the runtime and fetched a fresh chat token: six identical
 * `POST /browser/chat/token` calls landed within one millisecond in
 * production, which then tripped the per-visitor rate limit and 429'd the
 * visitor's own messages. Re-applying the same configuration — what happens
 * whenever an embed script runs a second time — did it too, for no change at
 * all.
 */
describe("runtime rebuilds on attribute writes", () => {
  const RUNTIME_ATTRS = {
    "api-url": "https://api.example.test",
    "workspace-id": "ws-1",
    "agent-id": "agent-1",
    "api-key": "pr_test",
    "persist-session": "true",
    "session-max-age": "3600",
    "visitor-tracking": "true",
    "visitor-max-age": "30",
  };

  /*
   * Counting runtime constructions rather than token requests. The token is
   * fetched lazily by the first call that needs one, so the network is a
   * downstream symptom; the rebuild itself is the thing under test, and it is
   * what makes a fresh token inevitable.
   */
  let rebuilds;

  beforeEach(() => {
    // One spy on the shared prototype, restored after each test — spying per
    // test would stack on the previous spy and carry its counts forward.
    rebuilds = vi.spyOn(
      customElements.get("promptrails-shop-assistant").prototype,
      "createRuntime",
    );
  });

  afterEach(() => rebuilds.mockRestore());

  async function mounted() {
    const widget = document.createElement("promptrails-shop-assistant");
    for (const [name, value] of Object.entries(RUNTIME_ATTRS)) widget.setAttribute(name, value);
    document.body.appendChild(widget);
    await new Promise((resolve) => setTimeout(resolve, 0));
    // The mount itself builds one; the tests are about what happens after.
    rebuilds.mockClear();
    return widget;
  }

  it("does not rebuild when an attribute is re-applied unchanged", async () => {
    const widget = await mounted();

    // Exactly what a re-run embed script does: write the same config again.
    for (const [name, value] of Object.entries(RUNTIME_ATTRS)) widget.setAttribute(name, value);
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rebuilds).not.toHaveBeenCalled();
  });

  it("rebuilds once for a batch of genuinely changed attributes", async () => {
    const widget = await mounted();

    widget.setAttribute("api-key", "pr_other");
    widget.setAttribute("agent-id", "agent-2");
    widget.setAttribute("workspace-id", "ws-2");
    await new Promise((resolve) => setTimeout(resolve, 0));

    // One rebuild for the batch, not one per attribute.
    expect(rebuilds).toHaveBeenCalledTimes(1);
  });

  it("leaves presentation attributes alone", async () => {
    const widget = await mounted();

    widget.setAttribute("brand", "Other");
    widget.setAttribute("accent-color", "#123456");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rebuilds).not.toHaveBeenCalled();
  });

  // The rebuild is deferred, so the element can be gone by the time it runs.
  it("does not rebuild after the element is removed", async () => {
    const widget = await mounted();

    widget.setAttribute("api-key", "pr_other");
    widget.remove();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(rebuilds).not.toHaveBeenCalled();
  });
});

/*
 * Upgrading an element the page has already placed in the DOM.
 *
 * When `customElements.define` runs after the host has created the element,
 * set its attributes and appended it, the browser replays
 * `attributeChangedCallback` for every observed attribute — null -> value, so
 * every one is a genuine change — and only then calls `connectedCallback`.
 *
 * Queueing a rebuild during that replay produced two runtimes per page load:
 * connectedCallback built the first, the queued task built a second. Measured
 * on a live storefront with Playwright — one connectedCallback, eight rebuild
 * queues, two createRuntime calls, two `POST /browser/chat/token`.
 *
 * happy-dom upgrades the element but performs no attribute replay (verified:
 * zero attributeChangedCallback calls), so the replay is driven by hand here,
 * in the order the spec gives it: every observed attribute while connected,
 * then connectedCallback.
 */
describe("upgrade of an element already in the DOM", () => {
  const RUNTIME_ATTRIBUTES = {
    "api-url": "https://api.example.test",
    "workspace-id": "ws-1",
    "agent-id": "agent-1",
    "api-key": "pr_test",
    "persist-session": "true",
    "session-max-age": "3600",
    "visitor-tracking": "true",
    "visitor-max-age": "30",
  };

  it("builds exactly one runtime", async () => {
    const Base = customElements.get("promptrails-shop-assistant");
    const tag = `probe-shop-assistant-${Math.random().toString(36).slice(2, 8)}`;

    // Holds connectedCallback back so the attribute replay lands first, the
    // way it does on a real upgrade.
    let connectable = false;
    customElements.define(
      tag,
      class extends Base {
        connectedCallback() {
          if (connectable) super.connectedCallback();
        }
      },
    );

    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(RUNTIME_ATTRIBUTES))
      element.setAttribute(name, value);
    document.body.appendChild(element);

    const builds = vi.spyOn(Base.prototype, "createRuntime");
    for (const [name, value] of Object.entries(RUNTIME_ATTRIBUTES)) {
      element.attributeChangedCallback(name, null, value);
    }
    connectable = true;
    element.connectedCallback();
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(builds).toHaveBeenCalledTimes(1);
    builds.mockRestore();
  });
});

/*
 * The other half of the same ordering question.
 *
 * An upgrade replays attributes and then connects; an embed that fetches its
 * credential lazily does the reverse — connect an unconfigured element, then
 * hand it a key once a visitor actually opens the assistant. Both arrive as
 * attributeChangedCallback on a connected element, and they need opposite
 * answers: skip the first (connectedCallback is about to build), act on the
 * second (nothing else ever will).
 *
 * Guarding on `!this.runtime` collapsed them, and the late one lost. The
 * element mounted with no key, built nothing, and was then refused its first
 * build forever because it had no runtime to rebuild — leaving `configured`
 * true, `runtime` null, and send() falling through to the local catalog with
 * "Demo mode" in the footer, on a correctly installed shop.
 */
describe("a host that configures the element after mounting it", () => {
  it("builds a runtime when the credential arrives late", async () => {
    const element = document.createElement("promptrails-shop-assistant");
    element.setAttribute("accent-color", "#000000");
    document.body.appendChild(element);
    await customElements.whenDefined("promptrails-shop-assistant");
    await Promise.resolve();

    expect(element.configured).toBe(false);
    expect(element.runtime, "an unconfigured mount must not build or fetch a token").toBeFalsy();

    element.setAttribute("workspace-id", "ws-1");
    element.setAttribute("agent-id", "agent-1");
    element.setAttribute("api-url", "https://api.example.test");
    element.setAttribute("api-key", "pr_test");
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(element.configured).toBe(true);
    expect(
      element.runtime,
      "a configured element with no runtime answers every message locally",
    ).toBeTruthy();
  });

  it("builds exactly once however many attributes the host sets", async () => {
    const element = document.createElement("promptrails-shop-assistant");
    document.body.appendChild(element);
    await customElements.whenDefined("promptrails-shop-assistant");
    await Promise.resolve();

    const builds = vi.spyOn(Object.getPrototypeOf(element), "createRuntime");
    element.setAttribute("workspace-id", "ws-1");
    element.setAttribute("agent-id", "agent-1");
    element.setAttribute("api-url", "https://api.example.test");
    element.setAttribute("api-key", "pr_test");
    await new Promise((resolve) => setTimeout(resolve, 0));

    // One, not four: the batch still collapses into a single microtask, which
    // is what stops a configuration handover being four chat-token requests.
    expect(builds).toHaveBeenCalledTimes(1);
    builds.mockRestore();
  });
});
