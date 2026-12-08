/* global CSS, CustomEvent, HTMLElement, URL, customElements, document, fetch, localStorage, location, navigator, queueMicrotask, requestAnimationFrame, sessionStorage, window */
import { createBrowserChatRuntime } from "../browser/runtime";
import { renderChatMarkdown } from "../lib/markdown";
import { normalizeChatUI } from "../ui/protocol";
import {
  hasMultiBuyCondition,
  storefrontCategory,
  storefrontLanguage,
  storefrontOfferLabel,
} from "./storefront-copy";

(() => {
  if (typeof window === "undefined" || typeof customElements === "undefined") return;

  const TAG = "promptrails-shop-assistant";
  if (customElements.get(TAG)) return;

  const DEFAULT_SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;
  const MAX_SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;
  const DEFAULT_CONSENT_MAX_AGE_DAYS = 180;
  const MAX_CONSENT_MAX_AGE_DAYS = 365;
  const ANSWER_RECOVERY_POLL_MS = 3000;
  const ANSWER_RECOVERY_WINDOW_MS = 90 * 1000;
  const CHAT_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5h14v10H9l-4 4V5Z"/></svg>';
  const THUMB_UP_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10v10H3V10h4Zm0 9h10.2a2 2 0 0 0 1.9-1.4l1.5-5A2 2 0 0 0 18.7 10H14l.7-3.4A2.2 2.2 0 0 0 12.5 4L7 10v9Z"/></svg>';
  const THUMB_DOWN_ICON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 14V4H3v10h4Zm0-9h10.2a2 2 0 0 1 1.9 1.4l1.5 5a2 2 0 0 1-1.9 2.6H14l.7 3.4a2.2 2.2 0 0 1-2.2 2.6L7 14V5Z"/></svg>';
  const slotPosition = [
    "0 0",
    "33.333% 0",
    "66.666% 0",
    "100% 0",
    "0 100%",
    "33.333% 100%",
    "66.666% 100%",
    "100% 100%",
  ];
  const safe = (value) =>
    String(value ?? "").replace(
      /[&<>'"]/g,
      (character) =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "'": "&#39;", '"': "&quot;" })[character],
    );
  // Looped rather than /\/+$/, which backtracks quadratically over a long
  // run of slashes that does not end the string; this value is an attribute
  // on the host page.
  const cleanBase = (value) => {
    let base = String(value ?? "").trim();
    while (base.endsWith("/")) {
      base = base.slice(0, -1);
    }
    return base;
  };
  const plainText = (value) =>
    String(value ?? "")
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  const visibleUserText = (value) => {
    const raw = String(value ?? "");
    const customerMessage = raw.match(
      /(?:^|\n)<MUSTERI_MESAJI>\s*\n?([\s\S]*?)\n?<\/MUSTERI_MESAJI>(?:\n|$)/,
    );
    return plainText(customerMessage?.[1] ?? raw);
  };
  const mediaUrl = (value) => {
    try {
      const parsed = new URL(String(value ?? "").trim(), location.href);
      return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.href : "";
    } catch {
      return "";
    }
  };
  const stringList = (value, fallback) => {
    if (!value) return fallback;
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? parsed.map(plainText).filter(Boolean).slice(0, 5) : fallback;
    } catch {
      return value.split("|").map(plainText).filter(Boolean).slice(0, 5);
    }
  };
  const stringMap = (value) => {
    try {
      const parsed = JSON.parse(value || "{}");
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
      return Object.fromEntries(
        Object.entries(parsed)
          .slice(0, 50)
          .map(([key, label]) => [plainText(key).slice(0, 120), plainText(label).slice(0, 120)])
          .filter(([key, label]) => key && label),
      );
    } catch {
      return {};
    }
  };
  const stylesheetUrl = (value) => {
    const candidate = String(value ?? "").trim();
    return /^(https?:\/\/|\/|\.\.\/|\.\/)/.test(candidate) ? candidate : "";
  };
  const boundedText = (value, maxLength = 500) => plainText(value).slice(0, maxLength);
  const actionOrigins = (value) =>
    stringList(value, [])
      .map((entry) => {
        try {
          const parsed = new URL(entry, location.href);
          return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : "";
        } catch {
          return "";
        }
      })
      .filter(Boolean);
  const allowedActionUrl = (value, allowedOrigins = []) => {
    try {
      const parsed = new URL(String(value ?? "").trim(), location.href);
      const developmentHttp =
        parsed.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
      if (parsed.protocol !== "https:" && !developmentHttp) return "";
      if (parsed.origin !== location.origin && !allowedOrigins.includes(parsed.origin)) return "";
      return parsed.href;
    } catch {
      return "";
    }
  };
  const actionLabel = (url, fallback, labels) => {
    const custom = boundedText(fallback, 80);
    if (custom) return custom;
    try {
      const hostname = new URL(url).hostname.toLowerCase();
      if (hostname === "api.whatsapp.com" || hostname === "wa.me") return labels.whatsapp;
    } catch {
      /* invalid URLs are filtered before labels are derived */
    }
    return labels.openLink;
  };
  const extractTextActions = (value, allowedOrigins, labels, localize) => {
    let message = String(value ?? "");
    const actions = [];
    for (const match of message.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
      // Inline Markdown links belong to the answer body. Extracting only their
      // URL would leave a broken `[label]()` fragment and a duplicate CTA.
      if (message.slice(match.index - 2, match.index) === "](") continue;
      const raw = match[0];
      const candidate = raw.replace(/[),.;!?]+$/, "");
      const url = allowedActionUrl(candidate, allowedOrigins);
      if (!url || actions.some((action) => action.url === url)) continue;
      actions.push({
        url,
        label: actionLabel(url, "", labels),
        ...(localize ? { localizeLabel: true } : {}),
      });
      message = message.replace(raw, " ");
      if (actions.length === 3) break;
    }
    return { text: plainText(message), actions };
  };
  const uniqueText = (values, maxItems = 20) =>
    [
      ...new Set(
        (Array.isArray(values) ? values : [])
          .map((value) => boundedText(value, 120))
          .filter(Boolean),
      ),
    ].slice(0, maxItems);
  const finiteNumber = (...values) => {
    for (const value of values) {
      const number = Number(value);
      if (Number.isFinite(number) && number >= 0) return number;
    }
    return 0;
  };
  const firstDefined = (...values) =>
    values.find((value) => value !== undefined && value !== null && value !== "");
  const availability = (value) => {
    if (typeof value === "boolean") return value;
    if (typeof value === "number") return value > 0;
    const normalized = plainText(value).toLocaleLowerCase("tr-TR");
    if (
      [
        "false",
        "0",
        "no",
        "hayır",
        "hayir",
        "out_of_stock",
        "out of stock",
        "stokta yok",
        "sold_out",
        "sold out",
      ].includes(normalized)
    )
      return false;
    if (
      ["true", "1", "yes", "evet", "in_stock", "in stock", "stokta", "available"].includes(
        normalized,
      )
    )
      return true;
    return undefined;
  };
  const colorSwatch = (value) => {
    const color = boundedText(value, 40).toLocaleLowerCase("tr-TR");
    const palette = {
      siyah: "#111111",
      black: "#111111",
      beyaz: "#ffffff",
      white: "#ffffff",
      ekru: "#f3eee2",
      krem: "#eee5d5",
      cream: "#eee5d5",
      bej: "#d8c3a5",
      beige: "#d8c3a5",
      bordo: "#6d1f2a",
      burgundy: "#6d1f2a",
      kırmızı: "#b3262d",
      red: "#b3262d",
      lacivert: "#17213c",
      navy: "#17213c",
      mavi: "#315b89",
      blue: "#315b89",
      yeşil: "#48624b",
      green: "#48624b",
      haki: "#656947",
      khaki: "#656947",
      gri: "#8b8b88",
      gray: "#8b8b88",
      grey: "#8b8b88",
      kahverengi: "#694d3a",
      brown: "#694d3a",
      camel: "#b98c5d",
      pembe: "#d89aaa",
      pink: "#d89aaa",
      mor: "#74557d",
      purple: "#74557d",
      turuncu: "#c96a32",
      orange: "#c96a32",
      sarı: "#d7b642",
      yellow: "#d7b642",
      altın: "#b99a4a",
      gold: "#b99a4a",
      gümüş: "#b8babd",
      silver: "#b8babd",
    };
    return /^#[\da-f]{3,8}$/i.test(color) ? color : palette[color] || "#c9c5bd";
  };
  const firstImageUrl = (value) => {
    const images = Array.isArray(value) ? value : value ? [value] : [];
    for (const image of images) {
      const candidate =
        typeof image === "string" ? image : (image?.url ?? image?.src ?? image?.image_url);
      const normalized = mediaUrl(candidate);
      if (normalized) return normalized;
    }
    return "";
  };
  const responseProduct = (entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
    const attributes =
      entry.attributes && typeof entry.attributes === "object" && !Array.isArray(entry.attributes)
        ? { ...entry, ...entry.attributes }
        : entry;
    const id = boundedText(attributes.id ?? attributes.product_id ?? attributes.urun_id, 160);
    const name = boundedText(
      attributes.name ?? attributes.title ?? attributes.product_name ?? attributes.urun_adi,
      240,
    );
    if (!id || !name) return null;
    const categoryValue = attributes.category ?? attributes.kategori;
    const category = boundedText(
      typeof categoryValue === "object"
        ? (categoryValue?.name ?? categoryValue?.title)
        : categoryValue,
      160,
    );
    const priceValue = attributes.price ?? attributes.fiyat;
    const price = finiteNumber(
      typeof priceValue === "object" ? priceValue?.min : priceValue,
      priceValue?.amount,
      priceValue?.value,
      attributes.sale_price,
    );
    const variants = (Array.isArray(attributes.variants) ? attributes.variants : []).map(
      (variant) => {
        const stockValue = firstDefined(
          variant?.stock,
          variant?.stock_quantity,
          variant?.stockQuantity,
          variant?.inventory_quantity,
          variant?.inventoryQuantity,
        );
        const availableValue = firstDefined(
          variant?.available,
          variant?.is_available,
          variant?.isAvailable,
          variant?.in_stock,
          variant?.inStock,
        );
        const stockAvailability = stockValue === undefined ? undefined : Number(stockValue) > 0;
        return {
          id: boundedText(variant?.id ?? variant?.variant_id ?? variant?.variantId, 160),
          size: boundedText(variant?.size, 120),
          color: boundedText(variant?.color, 120),
          available: availability(availableValue) ?? stockAvailability ?? true,
          stockKnown: availableValue !== undefined || stockValue !== undefined,
        };
      },
    );
    const availableVariants = variants.filter((variant) => variant.available);
    const optionVariants = availableVariants.length ? availableVariants : variants;
    const sizes = uniqueText(
      variants.length
        ? optionVariants.map((variant) => variant.size)
        : Array.isArray(attributes.sizes)
          ? attributes.sizes
          : [],
    );
    const colors = uniqueText(
      variants.length
        ? optionVariants.map((variant) => variant.color)
        : Array.isArray(attributes.colors)
          ? attributes.colors
          : [],
    );
    const requestedSize = boundedText(attributes.selected_size ?? attributes.selectedSize, 120);
    const requestedColor = boundedText(attributes.selected_color ?? attributes.selectedColor, 120);
    const selectedSize = sizes.includes(requestedSize) ? requestedSize : "";
    const selectedColor = colors.includes(requestedColor) ? requestedColor : "";
    const variantId = boundedText(
      attributes.selected_variant_id ??
        attributes.selectedVariantId ??
        attributes.variant_id ??
        attributes.variantId,
      160,
    );
    const selectedVariant = availableVariants.find((variant) => {
      const candidateID = variant.id;
      if (variantId && candidateID === variantId) return true;
      const sizeMatches = !selectedSize || variant.size === selectedSize;
      const colorMatches = !selectedColor || variant.color === selectedColor;
      return sizeMatches && colorMatches;
    });
    const productAvailability = availability(
      firstDefined(
        attributes.available,
        attributes.is_available,
        attributes.isAvailable,
        attributes.in_stock,
        attributes.inStock,
        attributes.status,
      ),
    );
    const productStock = firstDefined(
      attributes.stock,
      attributes.stock_quantity,
      attributes.stockQuantity,
      attributes.inventory_quantity,
      attributes.inventoryQuantity,
    );
    const inStock =
      productAvailability !== false &&
      (productStock === undefined || Number(productStock) > 0) &&
      (!variants.length || availableVariants.length > 0);
    const stockKnown =
      productAvailability !== undefined ||
      productStock !== undefined ||
      selectedVariant?.stockKnown === true;
    const compareAtValue =
      attributes.compare_at_price ??
      attributes.compareAtPrice ??
      attributes.compare_at ??
      attributes.compareAt ??
      attributes.original_price ??
      attributes.originalPrice ??
      attributes.list_price ??
      attributes.listPrice;
    const variantCompareAt =
      selectedVariant?.price?.compare_at ??
      selectedVariant?.price?.compareAt ??
      selectedVariant?.compare_at ??
      selectedVariant?.compareAt;
    let compareAt = finiteNumber(
      typeof compareAtValue === "object" ? compareAtValue?.min : compareAtValue,
      compareAtValue?.amount,
      compareAtValue?.value,
      variantCompareAt,
    );
    const sellingCompareAt = compareAt > price ? compareAt : 0;
    const promotions = (Array.isArray(attributes.promotions) ? attributes.promotions : [])
      .map((candidate) => {
        const condition = boundedText(candidate?.condition, 40).toLowerCase();
        const amounts = [candidate?.discounted_price, candidate?.discountedPrice];
        return {
          label: boundedText(candidate?.label, 160),
          condition,
          discountedPrice: finiteNumber(
            ...(condition === "multi_buy"
              ? amounts.filter(
                  (amount) =>
                    typeof amount === "number" ||
                    (typeof amount === "string" && /^\d+(?:\.\d+)?$/.test(amount.trim())),
                )
              : amounts),
          ),
        };
      })
      .filter(
        (candidate) =>
          candidate.label && candidate.discountedPrice > 0 && candidate.discountedPrice < price,
      );
    const promotion = promotions.find((candidate) => candidate.condition !== "multi_buy");
    const cartPromotion = promotions.find((candidate) => candidate.condition === "cart");
    const displayPrice = promotion?.discountedPrice || price;
    // Keep quantity-dependent offers separate from the primary price and
    // price comparison. They describe a qualifying purchase, not the price
    // of adding one item and not a discount stacked onto the cart price.
    const multiBuyPromotion = promotions.find(
      (candidate) =>
        candidate.condition === "multi_buy" && candidate.discountedPrice < displayPrice,
    );
    // A cart discount applies on top of the current selling price. When a
    // product also has a list price, showing that older price beside the cart
    // amount makes the label appear to describe the combined discount.
    if (promotion && (compareAt <= displayPrice || promotion.condition === "cart")) {
      compareAt = price;
    }
    const promotionLabel = (() => {
      if (!promotion?.label || !(compareAt > displayPrice)) return promotion?.label || "";
      // Keep merchant wording for non-cart offers with an older reference price.
      if (compareAt > price) return promotion.label;
      const percentagePattern = /(\d+(?:[.,]\d+)?)\s*%|%\s*(\d+(?:[.,]\d+)?)/g;
      const percentageMatches = [...promotion.label.matchAll(percentagePattern)];
      const lowerLabel = promotion.label.toLocaleLowerCase("tr");
      // Only rewrite an unambiguous single-discount label. Compound campaigns
      // and descriptive percentages (for example "100% pamuk") must keep the
      // merchant-authored wording rather than receiving a misleading partial
      // substitution.
      if (percentageMatches.length !== 1) return promotion.label;
      const statedPercent = percentageMatches[0];
      const matchStart = statedPercent.index ?? 0;
      const matchEnd = matchStart + statedPercent[0].length;
      const labelWithoutPercent = lowerLabel.slice(0, matchStart) + lowerLabel.slice(matchEnd);
      // Another number can represent a coupon, threshold, item count, or other
      // stacked benefit. Recomputing only the percentage would make that compound
      // campaign claim misleading, so preserve the merchant label verbatim.
      if (/\d/.test(labelWithoutPercent)) return promotion.label;
      const beforePercent = lowerLabel.slice(0, matchStart).trimEnd();
      const afterPercent = lowerLabel.slice(matchEnd).trimStart();
      const describesDiscount =
        /(?:indirim|discount)\s*$/.test(beforePercent) ||
        /^(?:oranında\s+)?(?:indirim|discount)\b/.test(afterPercent);
      if (!describesDiscount) return promotion.label;
      const effectivePercent = Math.round((1 - displayPrice / compareAt) * 100);
      if (!(effectivePercent > 0 && effectivePercent < 100)) return promotion.label;
      const stated = Number((statedPercent[1] || statedPercent[2]).replace(",", "."));
      if (Math.abs(stated - effectivePercent) < 1) return promotion.label;
      const effectiveLabel = statedPercent[0].trim().startsWith("%")
        ? `%${effectivePercent}`
        : `${effectivePercent}%`;
      return promotion.label.replace(statedPercent[0], effectiveLabel);
    })();
    const url = mediaUrl(attributes.url ?? attributes.product_url ?? attributes.link);
    // Without per-option variants the cart can only ever add the one variant the
    // answer selected, so offering the other sizes and colours would put an
    // option in the cart that the shopper did not pick.
    // Only a *selected* variant pins the options. A bare default variant_id must
    // not collapse a product's full size/colour list to a single choice.
    const pinned =
      !variants.length && (attributes.selected_variant_id ?? attributes.selectedVariantId);
    const pinnedOptions = (options, selected) =>
      selected ? [selected] : options.length === 1 ? options : [];
    return {
      id,
      slug: boundedText(attributes.slug, 200) || id,
      url,
      name,
      category,
      description: boundedText(attributes.description ?? attributes.aciklama, 800),
      price: displayPrice,
      compareAt: compareAt > displayPrice ? compareAt : 0,
      promotionLabel,
      ...(cartPromotion
        ? { cartPriceBreakdown: { price, compareAt: sellingCompareAt, ...cartPromotion } }
        : {}),
      multiBuyPromotion,
      imageUrl: firstImageUrl(
        attributes.imageUrl ?? attributes.image_url ?? attributes.image ?? attributes.images,
      ),
      sizes: pinned ? pinnedOptions(sizes, selectedSize) : sizes,
      colors: pinned ? pinnedOptions(colors, selectedColor) : colors,
      selectedSize,
      selectedColor,
      variantId:
        selectedVariant?.id ||
        (variants.some((variant) => variant.id) ? availableVariants[0]?.id || "" : variantId),
      selectedVariantIdProvided: Boolean(variantId),
      variants,
      inStock,
      stockKnown,
    };
  };

  class PromptRailsShopAssistant extends HTMLElement {
    static get observedAttributes() {
      return [
        "api-url",
        "workspace-id",
        "agent-id",
        "api-key",
        "catalog-url",
        "product-source",
        "product-card-mode",
        "product-price-display",
        "max-product-cards",
        "brand",
        "assistant-name",
        "assistant-mark",
        "launcher-title",
        "launcher-subtitle",
        "launcher-icon",
        "show-launcher-mark",
        "show-launcher-subtitle",
        "greeting",
        "greeting-mode",
        "placeholder",
        "quick-prompts",
        "accent-color",
        "currency",
        "locale",
        "conversation-localization",
        "stylesheet-url",
        "theme-css",
        "style-nonce",
        "persist-session",
        "session-max-age",
        "visitor-tracking",
        "visitor-max-age",
        "implicit-cart-action",
        "show-tool-activity",
        "show-activity-duration",
        "session-rating-enabled",
        "show-quantity",
        "color-picker",
        "tool-labels",
        "allowed-action-origins",
        "close-on-product-view",
        "legal-notice",
        "legal-url",
        "legal-link-label",
        "legal-accept-label",
        "legal-consent-required",
        "legal-consent-version",
        "legal-consent-max-age",
        "ai-disclaimer",
        "translations",
      ];
    }

    constructor() {
      super();
      this.root = this.attachShadow({ mode: "open" });
      this.catalog = [];
      this.messages = [];
      this.runtime = null;
      this.context = {};
      this.hydrationPromise = Promise.resolve();
      this.initializationPromise = null;
      this.opened = false;
      this.busy = false;
      this.ready = false;
      this.activeTools = new Map();
      this.cartTimers = new Map();
      this.recommendedProducts = new Set();
      this.cartDrawerProductId = "";
      this.cartDrawerTrigger = null;
      this.activityStartedAt = 0;
      this.activityTimer = 0;
      this.runtimeRebuildQueued = false;
      this.ratingVisible = false;
      this.ratingSessionId = "";
      this.ratedSessions = new Set();
      // Whether connectedCallback has finished its first pass. An upgrade
      // replays every attribute before it runs, so this is what separates
      // "the element is still being set up" from "the host configured it
      // later" — two orders that need opposite answers in queueRuntimeRebuild.
      this.connectedOnce = false;
      this.onWindowKey = (event) => this.handleWindowKey(event);
      this.onCartConfirmed = (event) => this.cartConfirmed(event);
      this.onCartFailed = (event) => this.cartFailed(event);
      this.onConnectivity = () => {
        const offline = this.root.querySelector(".offline");
        if (offline) offline.hidden = navigator.onLine;
      };
    }

    connectedCallback() {
      this.createRuntime();
      this.renderShell();
      this.bind();
      this.restore();
      this.hydrationPromise = this.hydrateSession();
      (this.config.productSource === "response" ? Promise.resolve() : this.loadCatalog()).finally(
        () => {
          this.ready = true;
        },
      );
      window.addEventListener("keydown", this.onWindowKey);
      window.addEventListener("promptrails:cart-confirmed", this.onCartConfirmed);
      window.addEventListener("promptrails:cart-failed", this.onCartFailed);
      window.addEventListener("online", this.onConnectivity);
      window.addEventListener("offline", this.onConnectivity);
      // Last, so anything above that happens to touch an attribute is still
      // treated as part of this first pass and does not queue a second build.
      this.connectedOnce = true;
    }

    disconnectedCallback() {
      this.setPageScrollLocked(false);
      window.removeEventListener("keydown", this.onWindowKey);
      window.removeEventListener("promptrails:cart-confirmed", this.onCartConfirmed);
      window.removeEventListener("promptrails:cart-failed", this.onCartFailed);
      window.removeEventListener("online", this.onConnectivity);
      window.removeEventListener("offline", this.onConnectivity);
      this.cartTimers.forEach((timer) => window.clearTimeout(timer));
      this.cartTimers.clear();
      window.clearInterval(this.activityTimer);
      if (typeof this.runtime?.disconnect === "function") this.runtime.disconnect();
    }

    /*
     * Attributes that identify the backend. Changing one has to rebuild the
     * runtime, because the old one is bound to the previous key/agent/session
     * policy. Changing anything else is presentation and only re-renders.
     */
    static RUNTIME_ATTRIBUTES = new Set([
      "api-url",
      "workspace-id",
      "agent-id",
      "api-key",
      "persist-session",
      "session-max-age",
      "visitor-tracking",
      "visitor-max-age",
    ]);

    attributeChangedCallback(name, oldValue, newValue) {
      if (!this.isConnected) return;
      // Setting an attribute to the value it already holds is not a change.
      // This callback used to ignore both values and rebuild regardless, so a
      // host re-applying its configuration — which is the ordinary way to
      // re-run an embed script — tore down a live runtime and fetched a new
      // token for nothing.
      if (oldValue === newValue) return;
      if (name === "session-rating-enabled" && newValue !== "true" && this.ratingVisible) {
        this.rememberSessionRating("skipped");
        this.ratingVisible = false;
        this.ratingSessionId = "";
      }
      if (PromptRailsShopAssistant.RUNTIME_ATTRIBUTES.has(name)) this.queueRuntimeRebuild();
      this.renderShell();
    }

    /*
     * One rebuild per batch of attribute writes.
     *
     * A host configures this element by setting attributes one after another,
     * and eight of them are runtime-affecting. Rebuilding inside the callback
     * meant eight teardowns and eight `POST /browser/chat/token` calls in the
     * same tick — observed in production as six identical token requests
     * within one millisecond, which then tripped the per-visitor rate limit
     * and 429'd the visitor's own messages.
     *
     * Deferring to a microtask lets the whole batch land first, so the
     * runtime is rebuilt once with the final configuration. Also re-checks
     * `isConnected`: the element may have been removed while queued.
     */
    queueRuntimeRebuild() {
      /*
       * Nothing to do before the first pass. Upgrading an element the page
       * already put in the DOM replays attributeChangedCallback for every
       * observed attribute — eight of them runtime-affecting, each a genuine
       * null -> value change — and only THEN calls connectedCallback. Queueing
       * there meant connectedCallback built the runtime and the queued task
       * immediately built a second one, which is the two-token page load this
       * was supposed to end.
       *
       * This used to test `!this.runtime`, which reads the same for an upgrade
       * and the opposite for a host that configures the element AFTER mounting
       * it. That order is not hypothetical: it is how an embed hands over a
       * credential it fetches late, so a page view that never opens the
       * assistant never asks for one. Such an element mounted unconfigured,
       * built nothing, and then — key in hand, `configured` true — was refused
       * its first build forever, because it had no runtime to rebuild. Every
       * message went to the local catalog fallback and the footer said Demo
       * mode, on a shop that was correctly installed.
       */
      if (!this.connectedOnce) return;
      // Still nothing to build: an unconfigured element setting attributes one
      // at a time would otherwise re-hydrate on each of them for no runtime.
      if (!this.runtime && !this.configured) return;
      if (this.runtimeRebuildQueued) return;
      this.runtimeRebuildQueued = true;
      queueMicrotask(() => {
        this.runtimeRebuildQueued = false;
        if (!this.isConnected) return;
        if (typeof this.runtime?.disconnect === "function") this.runtime.disconnect();
        this.createRuntime();
        this.hydrationPromise = this.hydrateSession();
      });
    }

    get config() {
      const requestedSessionMaxAge = Number(this.getAttribute("session-max-age"));
      const sessionMaxAgeSeconds =
        Number.isFinite(requestedSessionMaxAge) && requestedSessionMaxAge > 0
          ? Math.min(Math.floor(requestedSessionMaxAge), MAX_SESSION_MAX_AGE_SECONDS)
          : DEFAULT_SESSION_MAX_AGE_SECONDS;
      const requestedConsentMaxAge = Number(this.getAttribute("legal-consent-max-age"));
      const consentMaxAgeDays =
        Number.isFinite(requestedConsentMaxAge) && requestedConsentMaxAge > 0
          ? Math.min(Math.floor(requestedConsentMaxAge), MAX_CONSENT_MAX_AGE_DAYS)
          : DEFAULT_CONSENT_MAX_AGE_DAYS;
      const brand = this.getAttribute("brand")?.trim() || "Mağaza";
      return {
        apiUrl: cleanBase(this.getAttribute("api-url")),
        workspaceId: this.getAttribute("workspace-id")?.trim() ?? "",
        agentId: this.getAttribute("agent-id")?.trim() ?? "",
        apiKey: this.getAttribute("api-key")?.trim() ?? "",
        catalogUrl: this.getAttribute("catalog-url")?.trim() || "/api/katalog",
        productSource: this.getAttribute("product-source") === "response" ? "response" : "catalog",
        productCardMode:
          this.getAttribute("product-card-mode") === "summary" ? "summary" : "commerce",
        productPriceDisplay: this.getAttribute("product-price-display") === "storefront",
        maxProductCards: /^[1-5]$/.test(this.getAttribute("max-product-cards"))
          ? Number(this.getAttribute("max-product-cards"))
          : 3,
        brand,
        assistantName: this.getAttribute("assistant-name")?.trim() || `${brand} Stil Danışmanı`,
        assistantMark:
          plainText(this.getAttribute("assistant-mark") || brand)
            .slice(0, 2)
            .toLocaleUpperCase("tr-TR") || "AI",
        launcherTitle: this.getAttribute("launcher-title")?.trim() || "Stil danışmanı",
        launcherSubtitle: this.getAttribute("launcher-subtitle")?.trim() || "Size özel öneriler",
        launcherIcon: this.getAttribute("launcher-icon") === "message" ? "message" : "arrow",
        showLauncherMark: this.getAttribute("show-launcher-mark") !== "false",
        showLauncherSubtitle: this.getAttribute("show-launcher-subtitle") !== "false",
        greeting:
          this.getAttribute("greeting")?.trim() || "Merhaba, size nasıl yardımcı olabilirim?",
        greetingMode: this.getAttribute("greeting-mode") === "message" ? "message" : "welcome",
        placeholder: this.getAttribute("placeholder")?.trim() || "Nasıl bir parça arıyorsunuz?",
        quickPrompts: stringList(this.getAttribute("quick-prompts"), [
          "Günlük şık bir görünüm",
          "Bir davet için elbise",
          "Bütçeme göre öner",
        ]),
        accent: this.getAttribute("accent-color")?.trim() || "#121212",
        currency: this.getAttribute("currency")?.trim().toLocaleUpperCase() || "TRY",
        locale: this.getAttribute("locale")?.trim() || "tr-TR",
        conversationLocalization: this.getAttribute("conversation-localization") === "true",
        stylesheetUrl: stylesheetUrl(this.getAttribute("stylesheet-url")),
        themeCss: this.getAttribute("theme-css") || "",
        styleNonce: this.getAttribute("style-nonce")?.trim() || "",
        persistSession: this.getAttribute("persist-session") !== "false",
        sessionMaxAgeMs: sessionMaxAgeSeconds * 1000,
        visitorTracking: this.getAttribute("visitor-tracking") === "true",
        visitorMaxAgeSeconds: Math.min(
          Math.max(Number(this.getAttribute("visitor-max-age")) || 90 * 24 * 60 * 60, 1),
          90 * 24 * 60 * 60,
        ),
        implicitCartAction: this.getAttribute("implicit-cart-action") === "true",
        showToolActivity: this.getAttribute("show-tool-activity") !== "false",
        showActivityDuration: this.getAttribute("show-activity-duration") === "true",
        sessionRatingEnabled: this.getAttribute("session-rating-enabled") === "true",
        showQuantity: this.getAttribute("show-quantity") !== "false",
        colorPicker: this.getAttribute("color-picker") === "swatches" ? "swatches" : "select",
        toolLabels: stringMap(this.getAttribute("tool-labels")),
        allowedActionOrigins: actionOrigins(this.getAttribute("allowed-action-origins")),
        closeOnProductView: this.getAttribute("close-on-product-view") !== "false",
        legalNotice: boundedText(this.getAttribute("legal-notice"), 500),
        legalUrl: mediaUrl(this.getAttribute("legal-url")),
        legalLinkLabel: boundedText(this.getAttribute("legal-link-label"), 120),
        legalAcceptLabel: boundedText(this.getAttribute("legal-accept-label"), 80),
        legalConsentRequired: this.getAttribute("legal-consent-required") !== "false",
        legalConsentVersion: boundedText(this.getAttribute("legal-consent-version"), 80) || "1",
        legalConsentMaxAgeSeconds: consentMaxAgeDays * 24 * 60 * 60,
        aiDisclaimer: boundedText(this.getAttribute("ai-disclaimer"), 300),
      };
    }

    get labels() {
      return this.labelsFor(
        this.getAttribute("conversation-localization") === "true" ? this.replyLocale : undefined,
      );
    }

    labelsFor(locale = this.config.locale) {
      const english = {
        open: "Open chat",
        close: "Minimize chat",
        newChat: "Start a new chat",
        online: "Online",
        welcomeTitle: "Let's find it together.",
        message: "Your message",
        send: "Send message",
        thinking: "is reviewing options",
        poweredBy: "Powered by PromptRails",
        demo: "Demo mode",
        view: "View",
        add: "Add to cart",
        adding: "Adding…",
        added: "Added ✓",
        cartFailed: "Try again",
        size: "Size",
        color: "Color",
        quantity: "Quantity",
        multiBuy: "Multi-buy",
        shipping: "Shipment",
        order: "Order",
        feedback: "Was this helpful?",
        helpful: "Helpful",
        notHelpful: "Not helpful",
        offline: "You are offline. Check your connection.",
        retry: "Try again",
        toolWorking: "Checking the relevant information…",
        toolComplete: "Information found. Preparing your answer…",
        openLink: "Open link",
        whatsapp: "Message on WhatsApp",
        accept: "Accept",
        privacyPolicy: "Privacy policy",
        products: "Products",
        previousProducts: "Previous products",
        nextProducts: "Next products",
        chooseOptions: "Choose product options",
        closeOptions: "Close product options",
        chooseSize: "Choose a size",
        ratingTitle: "How was your chat experience?",
        ratingHint: "Rate from 1 to 5",
        ratingSkip: "Skip",
      };
      const turkish = {
        open: "Sohbeti aç",
        close: "Sohbeti küçült",
        newChat: "Yeni sohbet başlat",
        online: "Çevrimiçi",
        welcomeTitle: "Birlikte bulalım.",
        message: "Mesajınız",
        send: "Mesajı gönder",
        thinking: "seçkiyi inceliyor",
        poweredBy: "PromptRails ile çalışır",
        demo: "Demo modu",
        view: "İncele",
        add: "Sepete ekle",
        adding: "Ekleniyor…",
        added: "Sepete eklendi ✓",
        cartFailed: "Tekrar dene",
        size: "Beden",
        color: "Renk",
        quantity: "Adet",
        multiBuy: "Çoklu alım",
        shipping: "Kargo takibi",
        order: "Sipariş",
        feedback: "Bu öneri yardımcı oldu mu?",
        helpful: "Yardımcı oldu",
        notHelpful: "Yardımcı olmadı",
        offline: "Çevrimdışısınız. Bağlantınızı kontrol edin.",
        retry: "Tekrar deneyelim",
        toolWorking: "İlgili bilgileri kontrol ediyorum…",
        toolComplete: "Bilgileri buldum, yanıtınızı hazırlıyorum…",
        openLink: "Bağlantıyı aç",
        whatsapp: "WhatsApp'tan yaz",
        accept: "Kabul et",
        privacyPolicy: "Gizlilik politikası",
        products: "Ürünler",
        previousProducts: "Önceki ürünler",
        nextProducts: "Sonraki ürünler",
        chooseOptions: "Ürün seçeneklerini belirle",
        closeOptions: "Ürün seçeneklerini kapat",
        chooseSize: "Beden seç",
        ratingTitle: "Deneyiminiz nasıldı?",
        ratingHint: "Bu görüşmeyi 1 ile 5 arasında puanlayın.",
        ratingSkip: "Geç",
      };
      let custom = {};
      try {
        custom = JSON.parse(this.getAttribute("translations") || "{}");
      } catch {
        /* invalid overrides are ignored */
      }
      return {
        ...(locale.toLowerCase().startsWith("tr") ? turkish : english),
        ...custom,
      };
    }

    createRuntime() {
      if (!this.configured) return;
      this.migrateLegacySession();
      this.runtime = createBrowserChatRuntime({
        apiKey: this.config.apiKey,
        agentId: this.config.agentId,
        baseUrl: this.config.apiUrl,
        workspaceId: this.config.workspaceId,
        title: `${this.config.brand} web store`,
        metadata: { channel: "ecommerce_widget" },
        persistSession: this.config.persistSession,
        sessionMaxAge: Math.floor(this.config.sessionMaxAgeMs / 1000),
        visitorTracking: this.config.visitorTracking,
        visitorMaxAge: this.config.visitorMaxAgeSeconds,
        storageKey: `${this.storageKey}:session`,
        onEvent: (event) => this.emit("promptrails:runtime", event),
      });
    }

    get configured() {
      const { apiUrl, agentId, apiKey } = this.config;
      return Boolean(apiUrl && agentId && apiKey && !apiKey.startsWith("your_"));
    }

    get storageKey() {
      const { workspaceId, agentId } = this.config;
      return `promptrails-shop-widget:${workspaceId || "demo"}:${agentId || "local"}`;
    }

    get consentStorageKey() {
      return `${this.storageKey}:legal-consent:${this.config.legalConsentVersion}`;
    }

    get consentCookieName() {
      return `${this.storageKey}:legal-consent`.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120);
    }

    get consentRequired() {
      return Boolean(
        this.config.legalConsentRequired && this.config.legalNotice && this.config.legalUrl,
      );
    }

    hasLegalConsent() {
      if (!this.consentRequired) return true;
      try {
        const saved = JSON.parse(localStorage.getItem(this.consentStorageKey) || "null");
        if (saved?.version === this.config.legalConsentVersion && Number(saved?.acceptedAt) > 0)
          return true;
      } catch {
        /* local storage is optional */
      }
      try {
        const expected = encodeURIComponent(this.config.legalConsentVersion);
        return document.cookie
          .split(";")
          .some((entry) => entry.trim() === `${this.consentCookieName}=${expected}`);
      } catch {
        return false;
      }
    }

    acceptLegalConsent() {
      const acceptedAt = Date.now();
      try {
        localStorage.setItem(
          this.consentStorageKey,
          JSON.stringify({
            acceptedAt,
            version: this.config.legalConsentVersion,
          }),
        );
      } catch {
        /* cookie remains available as a fallback */
      }
      try {
        const secure = location.protocol === "https:" ? "; Secure" : "";
        document.cookie = `${this.consentCookieName}=${encodeURIComponent(this.config.legalConsentVersion)}; Path=/; Max-Age=${this.config.legalConsentMaxAgeSeconds}; SameSite=Lax${secure}`;
      } catch {
        /* local storage remains available as a fallback */
      }
      this.renderShell();
      requestAnimationFrame(() => this.root.querySelector("textarea")?.focus());
      this.emit("promptrails:legal-consent", {
        acceptedAt,
        version: this.config.legalConsentVersion,
      });
    }

    renderShell() {
      const {
        assistantName,
        assistantMark,
        launcherTitle,
        launcherSubtitle,
        launcherIcon,
        showLauncherMark,
        showLauncherSubtitle,
        greeting,
        greetingMode,
        placeholder,
        quickPrompts,
        accent,
        stylesheetUrl: customStylesheet,
        styleNonce,
        legalNotice,
        legalUrl,
        legalLinkLabel,
        legalAcceptLabel,
        aiDisclaimer,
      } = this.config;
      const labels = this.labels;
      const consented = this.hasLegalConsent();
      const legalLink = legalUrl
        ? `<a href="${safe(legalUrl)}" target="_blank" rel="noopener noreferrer">${safe(legalLinkLabel || labels.privacyPolicy)}</a>`
        : "";
      const legalText =
        legalNotice && legalLink
          ? safe(legalNotice).includes("{{link}}")
            ? safe(legalNotice).replace("{{link}}", legalLink)
            : `${safe(legalNotice)} ${legalLink}`
          : "";
      const inlineNotices = [
        consented && legalText && !this.consentRequired ? legalText : "",
        aiDisclaimer ? safe(aiDisclaimer) : "",
      ].filter(Boolean);
      const noticeText = inlineNotices.length
        ? `<p class="legal-summary" part="legal-notice ai-disclaimer">${inlineNotices.join(' <span aria-hidden="true">·</span> ')}</p>`
        : "";
      this.root.innerHTML = `<style${styleNonce ? ` nonce="${safe(styleNonce)}"` : ""}>${this.styles(accent)}${this.compactStyles()}</style>${customStylesheet ? `<link rel="stylesheet" href="${safe(customStylesheet)}">` : ""}
        <button class="launcher" part="launcher" type="button" aria-label="${safe(labels.open)}" aria-expanded="${this.opened}" aria-controls="pt-shop-panel" ${this.opened ? "hidden" : ""}>
          ${showLauncherMark ? `<span class="launcher-mark">${safe(assistantMark)}</span>` : ""}<span><strong>${safe(launcherTitle)}</strong>${showLauncherSubtitle ? `<small>${safe(launcherSubtitle)}</small>` : ""}</span><i aria-hidden="true">${launcherIcon === "message" ? CHAT_ICON : "↗"}</i>
        </button>
        <section id="pt-shop-panel" class="panel ${this.opened ? "is-open" : ""}" part="panel" role="dialog" aria-modal="false" aria-label="${safe(assistantName)}" aria-hidden="${!this.opened}">
          <header part="header"><div><span class="avatar">${safe(assistantMark)}</span><p><strong>${safe(assistantName)}</strong><small><i></i> ${safe(labels.online)}</small></p></div><div class="panel-actions"><button class="new-chat" type="button" aria-label="${safe(labels.newChat)}" title="${safe(labels.newChat)}">＋</button><button class="close" type="button" aria-label="${safe(labels.close)}">×</button></div></header>
          <div class="conversation" role="log" aria-live="polite" part="messages">
            ${greetingMode === "message" ? `<div class="welcome welcome-message message assistant"><span class="mini-avatar">${safe(assistantMark)}</span><div><p>${safe(greeting)}</p></div></div>` : `<div class="welcome"><span class="welcome-mark">${safe(assistantMark)}</span><h2>${safe(labels.welcomeTitle)}</h2><p>${safe(greeting)}</p></div>`}
            ${consented ? `<div class="quick initial">${quickPrompts.map((prompt) => `<button type="button">${safe(prompt)}</button>`).join("")}</div>` : ""}
            <div class="messages"></div>
            <div class="offline" ${navigator.onLine ? "hidden" : ""}>${safe(labels.offline)}</div>
            <div class="typing" part="activity" role="status" aria-live="polite" hidden><span></span><span></span><span></span><em>${safe(assistantName)} ${safe(labels.thinking)}</em>${this.config.showActivityDuration ? "<time>0 sn</time>" : ""}</div>
          </div>
          <button class="cart-drawer-backdrop" type="button" aria-label="${safe(labels.closeOptions)}" hidden></button>
          <aside class="cart-drawer" part="cart-drawer" role="dialog" aria-modal="true" aria-label="${safe(labels.chooseOptions)}" hidden></aside>
          <aside class="session-rating" part="session-rating" role="dialog" aria-modal="true" aria-labelledby="pt-session-rating-title" hidden>
            <div><h2 id="pt-session-rating-title">${safe(labels.ratingTitle)}</h2><p>${safe(labels.ratingHint)}</p></div>
            <div class="session-rating-options" role="group" aria-label="${safe(labels.ratingHint)}">${[1, 2, 3, 4, 5].map((score) => `<button type="button" data-session-rating="${score}" aria-label="${score} / 5">${score}</button>`).join("")}</div>
            <button class="session-rating-skip" type="button">${safe(labels.ratingSkip)}</button>
          </aside>
          ${consented ? `<form class="composer" part="composer"><label class="sr-only" for="pt-message">${safe(labels.message)}</label><textarea id="pt-message" rows="1" maxlength="800" placeholder="${safe(placeholder)}"></textarea><button type="submit" aria-label="${safe(labels.send)}">↑</button></form>` : `<aside class="legal-consent" part="legal-consent" role="note"><p>${legalText}</p><button class="accept-legal" type="button">${safe(legalAcceptLabel || labels.accept)}</button></aside>`}
          ${noticeText}
          <footer part="footer"><span>✦</span> ${safe(labels.poweredBy)}${this.configured ? "" : ` · ${safe(labels.demo)}`}</footer>
        </section>`;
      this.applyThemeCss();
      this.shellCopyLocale = undefined;
      this.paintMessages();
      if (this.cartDrawerProductId) this.renderCartDrawer();
      this.bind();
      this.syncSessionRatingUI();
    }

    applyThemeCss() {
      const { themeCss, styleNonce } = this.config;
      if (!themeCss) return;
      const style = document.createElement("style");
      style.dataset.promptrailsTheme = "true";
      if (styleNonce) style.setAttribute("nonce", styleNonce);
      style.textContent = themeCss;
      this.root.append(style);
    }

    bind() {
      const launcher = this.root.querySelector(".launcher");
      const close = this.root.querySelector(".close");
      const newChat = this.root.querySelector(".new-chat");
      const form = this.root.querySelector(".composer");
      const acceptLegal = this.root.querySelector(".accept-legal");
      if (launcher) launcher.onclick = () => this.toggle(!this.opened);
      if (close) close.onclick = () => this.requestClose();
      if (newChat) newChat.onclick = () => this.startNewSession();
      if (acceptLegal) acceptLegal.onclick = () => this.acceptLegalConsent();
      if (form)
        form.onsubmit = (event) => {
          event.preventDefault();
          const input = this.root.querySelector("textarea");
          const content = input.value.trim();
          if (!content || this.busy) return;
          input.value = "";
          this.send(content);
        };
      const textarea = this.root.querySelector("textarea");
      if (textarea)
        textarea.onkeydown = (event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            form?.requestSubmit();
          }
        };
      this.root.querySelectorAll(".initial button").forEach((button) => {
        button.onclick = () => {
          this.emit("promptrails:quick-prompt", { promptLabel: button.textContent });
          this.send(button.textContent);
        };
      });
      this.root.querySelectorAll("[data-quick]").forEach((button) => {
        button.onclick = () => {
          this.emit("promptrails:quick-prompt", { promptLabel: button.textContent });
          this.send(button.dataset.quick);
        };
      });
      this.root.querySelectorAll(".recommendations-carousel").forEach((carousel) => {
        const track = carousel.querySelector(".recommendations-list");
        const previous = carousel.querySelector('[data-carousel-step="-1"]');
        const next = carousel.querySelector('[data-carousel-step="1"]');
        if (!track || !previous || !next) return;
        const update = () => {
          previous.disabled = track.scrollLeft <= 2;
          next.disabled = track.scrollLeft >= track.scrollWidth - track.clientWidth - 2;
        };
        const move = (direction) => {
          const cards = [...track.querySelectorAll(".recommendation")];
          if (!cards.length) return;
          const current = cards.reduce(
            (closest, card, index) =>
              Math.abs(card.offsetLeft - track.scrollLeft) <
              Math.abs(cards[closest].offsetLeft - track.scrollLeft)
                ? index
                : closest,
            0,
          );
          const target = cards[Math.max(0, Math.min(cards.length - 1, current + direction))];
          track.scrollTo({ left: target.offsetLeft - cards[0].offsetLeft, behavior: "smooth" });
          window.setTimeout(update, 350);
        };
        previous.onclick = () => move(-1);
        next.onclick = () => move(1);
        track.onscroll = update;
        update();
      });
      this.root.querySelectorAll("[data-view]").forEach((button) => {
        button.onclick = () => {
          if (this.config.closeOnProductView) this.toggle(false);
          const product = this.findProduct(button.dataset.productId);
          this.emit("promptrails:product-view", {
            slug: button.dataset.view,
            productId: button.dataset.productId,
            ...(product?.url ? { url: product.url } : {}),
            ...(product?.name ? { name: product.name } : {}),
          });
        };
      });
      this.root.querySelectorAll("[data-cart-drawer-open]").forEach((button) => {
        button.onclick = () => {
          // The card's add button: the shopper asked to add this product, even
          // though the drawer still has to take a size before the cart call.
          const product = this.findProduct(button.dataset.cartDrawerOpen);
          if (product)
            this.emit("promptrails:cart-intent", {
              productId: product.id,
              slug: product.slug,
              ...(product.name ? { name: product.name } : {}),
            });
          this.openCartDrawer(button.dataset.cartDrawerOpen, button);
        };
      });
      this.root.querySelectorAll("[data-add]").forEach((button) => {
        button.onclick = () => {
          const product = this.findProduct(button.dataset.add);
          if (!product) return;
          this.requestCartAdd(product, button);
        };
      });
      this.root.querySelectorAll("[data-variant]").forEach((select) => {
        const product = this.findProduct(select.dataset.productId);
        const initialValue =
          select.dataset.variant === "size"
            ? product?.selectedSize
            : select.dataset.variant === "color"
              ? product?.selectedColor
              : "";
        if (initialValue && [...select.options].some((option) => option.value === initialValue)) {
          select.value = initialValue;
          this.selectedVariants ||= {};
          this.selectedVariants[select.dataset.productId] ||= {};
          this.selectedVariants[select.dataset.productId][select.dataset.variant] = initialValue;
        }
        select.onchange = () => {
          this.selectedVariants ||= {};
          this.selectedVariants[select.dataset.productId] ||= {};
          this.selectedVariants[select.dataset.productId][select.dataset.variant] = select.value;
        };
      });
      this.root.querySelectorAll("[data-color-value]").forEach((button) => {
        button.onclick = () => {
          const productId = button.dataset.productId;
          this.selectedVariants ||= {};
          this.selectedVariants[productId] ||= {};
          this.selectedVariants[productId].color = button.dataset.colorValue;
          button.parentElement?.querySelectorAll("[data-color-value]").forEach((item) => {
            item.setAttribute("aria-pressed", String(item === button));
          });
          const value = button.closest("label")?.querySelector(".swatch-value");
          if (value) value.textContent = button.dataset.colorValue;
        };
      });
      this.root.querySelectorAll("[data-feedback]").forEach((button) => {
        button.onclick = () =>
          this.submitFeedback(Number(button.dataset.messageIndex), Number(button.dataset.feedback));
      });
      this.root.querySelectorAll("[data-session-rating]").forEach((button) => {
        button.onclick = () => this.submitSessionRating(Number(button.dataset.sessionRating));
      });
      const ratingSkip = this.root.querySelector(".session-rating-skip");
      if (ratingSkip) ratingSkip.onclick = () => this.dismissSessionRating();
      this.root.querySelectorAll("[data-action-url]").forEach((link) => {
        link.onclick = () =>
          this.emit("promptrails:action-open", {
            url: link.href,
            label: link.textContent?.trim() || "",
          });
      });
      const drawerBackdrop = this.root.querySelector(".cart-drawer-backdrop");
      if (drawerBackdrop) drawerBackdrop.onclick = () => this.closeCartDrawer();
      this.bindCartDrawer();
    }

    availableVariants(product) {
      return (Array.isArray(product?.variants) ? product.variants : []).filter(
        (variant) => variant?.available !== false,
      );
    }

    resolvedVariant(product, selected = {}) {
      const variants = this.availableVariants(product);
      if (!variants.length) return product?.variantId ? { id: product.variantId } : null;
      return (
        variants.find(
          (variant) =>
            (!selected.size || variant.size === selected.size) &&
            (!selected.color || variant.color === selected.color),
        ) || null
      );
    }

    openCartDrawer(productId, trigger) {
      const product = this.findProduct(productId);
      if (!product || product.canAdd === false || product.inStock === false) return;
      const variants = this.availableVariants(product);
      const preferred =
        variants.find((variant) => variant.id === product.variantId) ||
        variants.find(
          (variant) =>
            (!product.selectedSize || variant.size === product.selectedSize) &&
            (!product.selectedColor || variant.color === product.selectedColor),
        ) ||
        variants[0];
      this.selectedVariants ||= {};
      this.selectedVariants[product.id] = {
        size: preferred?.size || product.selectedSize || product.sizes?.[0] || "",
        color: preferred?.color || product.selectedColor || product.colors?.[0] || "",
        quantity: Number(this.selectedVariants[product.id]?.quantity) || 1,
      };
      this.cartDrawerProductId = product.id;
      this.cartDrawerTrigger = trigger || null;
      this.cartDrawerLocale = this.config.conversationLocalization
        ? trigger?.closest(".message")?.lang || undefined
        : undefined;
      this.renderCartDrawer();
    }

    closeCartDrawer({ restoreFocus = true } = {}) {
      const drawer = this.root.querySelector(".cart-drawer");
      const backdrop = this.root.querySelector(".cart-drawer-backdrop");
      if (drawer) drawer.hidden = true;
      if (backdrop) backdrop.hidden = true;
      this.cartDrawerProductId = "";
      this.cartDrawerLocale = undefined;
      if (restoreFocus) this.cartDrawerTrigger?.focus();
      this.cartDrawerTrigger = null;
    }

    renderCartDrawer() {
      const drawer = this.root.querySelector(".cart-drawer");
      const backdrop = this.root.querySelector(".cart-drawer-backdrop");
      const product = this.findProduct(this.cartDrawerProductId);
      if (
        !drawer ||
        !backdrop ||
        !product ||
        product.canAdd === false ||
        product.inStock === false
      ) {
        this.closeCartDrawer({ restoreFocus: false });
        return;
      }
      const selected = this.selectedVariants?.[product.id] || {};
      const variants = this.availableVariants(product);
      const sizes = uniqueText(
        variants.map((variant) => variant.size).filter(Boolean).length
          ? variants.map((variant) => variant.size)
          : product.sizes,
      );
      if (sizes.length && !sizes.includes(selected.size)) selected.size = sizes[0];
      const colorVariants = variants.filter(
        (variant) => !selected.size || !variant.size || variant.size === selected.size,
      );
      const colors = uniqueText(
        colorVariants.map((variant) => variant.color).filter(Boolean).length
          ? colorVariants.map((variant) => variant.color)
          : product.colors,
      );
      if (colors.length && !colors.includes(selected.color)) selected.color = colors[0];
      const resolved = this.resolvedVariant(product, selected);
      const canSubmit = !variants.length || Boolean(resolved?.id);
      const labels = this.labelsFor(this.cartDrawerLocale);
      const category = this.cartDrawerLocale
        ? storefrontCategory(product.category, this.cartDrawerLocale)
        : product.category;
      if (this.cartDrawerLocale) drawer.lang = this.cartDrawerLocale;
      else drawer.removeAttribute("lang");
      drawer.setAttribute("aria-label", labels.chooseOptions);
      backdrop.setAttribute("aria-label", labels.closeOptions);
      drawer.innerHTML = `<div class="cart-drawer-handle" aria-hidden="true"></div>
        <div class="cart-drawer-header"><div><small>${safe(category)}</small><h3>${safe(product.name)}</h3></div><button type="button" data-cart-drawer-close aria-label="${safe(labels.closeOptions)}">×</button></div>
        ${sizes.length ? `<fieldset><legend>${safe(labels.size)}</legend><div class="drawer-options">${sizes.map((size) => `<button type="button" data-drawer-option="size" data-option-value="${safe(size)}" aria-pressed="${size === selected.size}">${safe(size)}</button>`).join("")}</div></fieldset>` : ""}
        ${colors.length ? `<fieldset><legend>${safe(labels.color)}</legend><div class="drawer-options drawer-colors">${colors.map((color) => `<button type="button" data-drawer-option="color" data-option-value="${safe(color)}" aria-pressed="${color === selected.color}"><i style="--swatch:${colorSwatch(color)}"></i>${safe(color)}</button>`).join("")}</div></fieldset>` : ""}
        ${this.config.showQuantity ? `<label class="drawer-quantity"><span>${safe(labels.quantity)}</span><select data-drawer-quantity><option${selected.quantity === 1 ? " selected" : ""}>1</option><option${selected.quantity === 2 ? " selected" : ""}>2</option><option${selected.quantity === 3 ? " selected" : ""}>3</option></select></label>` : ""}
        <button type="button" class="drawer-add" data-add="${safe(product.id)}"${canSubmit ? "" : " disabled"}>${safe(canSubmit ? labels.add : labels.chooseSize)}</button>`;
      drawer.hidden = false;
      backdrop.hidden = false;
      this.bindCartDrawer();
      requestAnimationFrame(() => drawer.querySelector("[data-cart-drawer-close]")?.focus());
    }

    bindCartDrawer() {
      const drawer = this.root.querySelector(".cart-drawer");
      if (!drawer || drawer.hidden) return;
      const close = drawer.querySelector("[data-cart-drawer-close]");
      if (close) close.onclick = () => this.closeCartDrawer();
      drawer.querySelectorAll("[data-drawer-option]").forEach((button) => {
        button.onclick = () => {
          const product = this.findProduct(this.cartDrawerProductId);
          if (!product) return;
          this.selectedVariants ||= {};
          this.selectedVariants[product.id] ||= {};
          this.selectedVariants[product.id][button.dataset.drawerOption] =
            button.dataset.optionValue;
          this.renderCartDrawer();
        };
      });
      const quantity = drawer.querySelector("[data-drawer-quantity]");
      if (quantity)
        quantity.onchange = () => {
          const selected = this.selectedVariants?.[this.cartDrawerProductId];
          if (selected) selected.quantity = Number(quantity.value) || 1;
        };
      const add = drawer.querySelector("[data-add]");
      if (add)
        add.onclick = () => {
          const product = this.findProduct(add.dataset.add);
          if (product) this.requestCartAdd(product, add, { viaDrawer: true });
        };
    }

    requestCartAdd(product, button, { viaDrawer = false } = {}) {
      if (!product || product.canAdd === false || product.inStock === false || button.disabled)
        return;
      const selected = this.selectedVariants?.[product.id] || {};
      const variant = this.resolvedVariant(product, selected);
      const labels = this.cartButtonLabels(button);
      // Clamp the cached pick to an option this product actually offers. A pinned
      // product (its size list collapsed to the one selected variant) must not
      // emit a stale size left in the cache by an earlier render of the same id;
      // the drawer clamps the same way (renderCartDrawer), the direct add did not.
      const size = product.sizes?.includes(selected.size)
        ? selected.size
        : product.selectedSize || product.sizes?.[0];
      const color = product.colors?.includes(selected.color)
        ? selected.color
        : product.selectedColor || product.colors?.[0];
      button.disabled = true;
      button.dataset.idleLabel = button.textContent || labels.add;
      button.textContent = labels.adding;
      this.emit("promptrails:cart-add", {
        productId: product.id,
        variantId: variant?.id || (!product.variants?.length ? product.variantId : undefined),
        slug: product.slug,
        ...(product.name ? { name: product.name } : {}),
        size,
        color,
        quantity: Number(selected.quantity) || 1,
        // Its promptrails:cart-intent already reported the shopper's click.
        ...(viaDrawer ? { viaDrawer: true } : {}),
      });
      window.clearTimeout(this.cartTimers.get(product.id));
      this.cartTimers.set(
        product.id,
        window.setTimeout(() => {
          this.cartFailed({ detail: { productId: product.id } });
          this.emit("promptrails:error", {
            code: "cart_confirmation_timeout",
            productId: product.id,
          });
        }, 10_000),
      );
    }

    toggle(next) {
      if (!next && this.cartDrawerProductId) this.closeCartDrawer({ restoreFocus: false });
      if (!next && this.ratingVisible) {
        this.rememberSessionRating("skipped");
        this.ratingVisible = false;
        this.ratingSessionId = "";
        this.syncSessionRatingUI();
      }
      this.opened = next;
      this.setPageScrollLocked(next);
      this.root.querySelector(".panel")?.classList.toggle("is-open", next);
      this.root.querySelector(".panel")?.setAttribute("aria-hidden", String(!next));
      const launcher = this.root.querySelector(".launcher");
      launcher?.setAttribute("aria-expanded", String(next));
      if (launcher) launcher.hidden = next;
      if (next && !this.isMobileViewport()) {
        requestAnimationFrame(() =>
          (
            this.root.querySelector("textarea") || this.root.querySelector(".accept-legal")
          )?.focus(),
        );
      }
      this.emit(next ? "promptrails:open" : "promptrails:close", {});
      if (next && this.runtime) void this.prepare().catch(() => {});
    }

    /**
     * Warm the browser token and resumable chat session while the shopper is
     * reading the greeting. A site-extension loader may pass the promise that
     * supplies the browser credential; send() then waits for the same promise
     * instead of briefly falling through to the local demo answer.
     */
    prepare(initializer) {
      const previous = this.initializationPromise;
      if (previous && initializer === undefined) return previous;
      const pending = Promise.all([previous || Promise.resolve(), Promise.resolve(initializer)])
        .then(() => Promise.resolve())
        .then(() => {
          if (!this.runtime) throw new Error("Chat runtime is not configured.");
          return this.runtime.prepare?.();
        });
      const task = pending.finally(() => {
        if (this.initializationPromise === task) this.initializationPromise = null;
      });
      this.initializationPromise = task;
      return task;
    }

    sessionRatingKey(sessionId) {
      return `${this.storageKey}:session-rating:${sessionId}`;
    }

    sessionRatingStorage() {
      try {
        return this.config.persistSession ? localStorage : sessionStorage;
      } catch {
        return null;
      }
    }

    shouldRequestSessionRating() {
      if (!this.config.sessionRatingEnabled || this.ratingVisible || this.busy) return false;
      // A locally-generated error reply (role "assistant", marked with error)
      // is not a completed assistant response: rating after only a failed turn
      // would consume the session's one prompt before a later retry succeeds.
      if (!this.messages.some((message) => message.role === "assistant" && !message.error))
        return false;
      const sessionId = this.runtime?.sessionId;
      if (!sessionId) return false;
      return !this.hasRememberedSessionRating(sessionId);
    }

    hasRememberedSessionRating(sessionId) {
      if (this.ratedSessions.has(sessionId)) return true;
      try {
        const storage = this.sessionRatingStorage();
        return Boolean(storage && storage.getItem(this.sessionRatingKey(sessionId)) !== null);
      } catch {
        return false;
      }
    }

    requestClose() {
      if (!this.opened) return;
      if (this.ratingVisible) {
        this.dismissSessionRating();
        return;
      }
      if (!this.shouldRequestSessionRating()) {
        this.toggle(false);
        return;
      }
      if (this.cartDrawerProductId) this.closeCartDrawer({ restoreFocus: false });
      this.ratingVisible = true;
      this.ratingSessionId = this.runtime?.sessionId || "";
      this.syncSessionRatingUI();
    }

    rememberSessionRating(value) {
      const sessionId = this.ratingSessionId || this.runtime?.sessionId;
      if (!sessionId) return "";
      this.ratedSessions.add(sessionId);
      try {
        this.sessionRatingStorage()?.setItem(this.sessionRatingKey(sessionId), String(value));
      } catch {
        /* persistence is optional */
      }
      return sessionId;
    }

    submitSessionRating(score) {
      if (!Number.isInteger(score) || score < 1 || score > 5) return;
      const pendingSessionId = this.ratingSessionId || this.runtime?.sessionId;
      if (!pendingSessionId || this.hasRememberedSessionRating(pendingSessionId)) {
        this.finishSessionRating();
        return;
      }
      const sessionId = this.rememberSessionRating(score);
      if (!sessionId) return;
      this.emit("promptrails:session-rating", { sessionId, score });
      this.finishSessionRating();
    }

    dismissSessionRating() {
      this.rememberSessionRating("skipped");
      this.finishSessionRating();
    }

    finishSessionRating() {
      this.ratingVisible = false;
      this.ratingSessionId = "";
      this.syncSessionRatingUI();
      this.toggle(false);
    }

    syncSessionRatingUI() {
      const panel = this.root.querySelector(".panel");
      const rating = this.root.querySelector(".session-rating");
      panel?.classList.toggle("is-rating", this.ratingVisible);
      if (rating) rating.hidden = !this.ratingVisible;
      for (const child of panel?.children || []) {
        if (child === rating) continue;
        const header = child.matches?.("header");
        if (this.ratingVisible && !header) child.setAttribute("inert", "");
        else child.removeAttribute("inert");
        const newChat = header ? child.querySelector(".new-chat") : null;
        if (this.ratingVisible) newChat?.setAttribute("inert", "");
        else newChat?.removeAttribute("inert");
      }
      if (this.ratingVisible) this.focusSessionRating();
    }

    focusSessionRating() {
      requestAnimationFrame(() => {
        if (!this.opened || !this.ratingVisible) return;
        const rating = this.root.querySelector(".session-rating");
        if (!rating || rating.contains(this.root.activeElement)) return;
        rating.querySelector("[data-session-rating]")?.focus();
      });
    }

    isMobileViewport() {
      return (
        typeof window.matchMedia === "function" &&
        window.matchMedia("(max-width: 560px), (pointer: coarse)").matches
      );
    }

    setPageScrollLocked(locked) {
      if (locked && this.isMobileViewport()) {
        if (this.pageOverflowBeforeOpen === undefined) {
          this.pageOverflowBeforeOpen = document.documentElement.style.overflow;
        }
        document.documentElement.style.overflow = "hidden";
        return;
      }
      if (this.pageOverflowBeforeOpen !== undefined) {
        document.documentElement.style.overflow = this.pageOverflowBeforeOpen;
        this.pageOverflowBeforeOpen = undefined;
      }
    }

    open() {
      this.toggle(true);
    }
    close() {
      this.requestClose();
    }
    newSession() {
      return this.startNewSession();
    }
    clearVisitor() {
      this.runtime?.clearVisitor();
    }
    updateContext(context = {}) {
      this.context = { ...this.context, ...context };
    }
    destroy() {
      this.remove();
    }

    handleWindowKey(event) {
      if (event.key === "Escape" && this.cartDrawerProductId) {
        event.preventDefault();
        this.closeCartDrawer();
        return;
      }
      if (event.key === "Escape" && this.opened) {
        event.preventDefault();
        if (this.ratingVisible) this.dismissSessionRating();
        else this.requestClose();
        return;
      }
      if (!this.opened || event.key !== "Tab") return;
      const focusRoot = this.ratingVisible ? this.root.querySelector(".session-rating") : this.root;
      const focusable = [
        ...(focusRoot?.querySelectorAll(
          'button:not([disabled]), textarea:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ) || []),
      ];
      if (this.ratingVisible) {
        const close = this.root.querySelector(".close:not([disabled])");
        if (close) focusable.unshift(close);
      }
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable.at(-1);
      const active = this.root.activeElement;
      if (this.ratingVisible && !focusable.includes(active)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    }

    emit(name, detail) {
      this.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true }));
    }

    async startNewSession() {
      if (this.ratingVisible) this.rememberSessionRating("skipped");
      this.messages = [];
      this.ratingVisible = false;
      this.ratingSessionId = "";
      this.syncSessionRatingUI();
      this.recommendedProducts = new Set();
      this.selectedVariants = {};
      try {
        localStorage.removeItem(this.storageKey);
        sessionStorage.removeItem(this.storageKey);
      } catch {
        /* storage is optional */
      }
      await this.runtime?.newSession();
      this.paintMessages();
      this.root.querySelector("textarea")?.focus();
      this.emit("promptrails:session-new", {});
    }

    async loadCatalog() {
      try {
        const response = await fetch(this.config.catalogUrl, {
          headers: { Accept: "application/json" },
          credentials: "same-origin",
        });
        if (!response.ok) throw new Error("Katalog yüklenemedi");
        const body = await response.json();
        this.catalog = Array.isArray(body.products)
          ? body.products
          : Array.isArray(body.data?.products)
            ? body.data.products
            : [];
      } catch {
        this.catalog = [];
      }
    }

    findProduct(id) {
      const expected = String(id ?? "");
      return (
        this.catalog.find((item) => String(item.id) === expected) ||
        this.messages
          .flatMap((message) => message.products || [])
          .find((item) => String(item.id) === expected)
      );
    }

    restore() {
      if (!this.config.persistSession) return;
      try {
        const serialized =
          localStorage.getItem(this.storageKey) || sessionStorage.getItem(this.storageKey) || "{}";
        const saved = JSON.parse(serialized);
        const lastActivityAt = Number(saved.lastActivityAt);
        const age = Date.now() - lastActivityAt;
        if (!Number.isFinite(lastActivityAt) || age < 0 || age > this.config.sessionMaxAgeMs) {
          localStorage.removeItem(this.storageKey);
          sessionStorage.removeItem(this.storageKey);
          return;
        }
        this.messages = Array.isArray(saved.messages)
          ? saved.messages
              .slice(-20)
              .map((message) =>
                message?.role === "user"
                  ? { ...message, text: visibleUserText(message.text) }
                  : message,
              )
          : [];
        localStorage.setItem(
          this.storageKey,
          JSON.stringify({ messages: this.messages, lastActivityAt }),
        );
        sessionStorage.removeItem(this.storageKey);
        this.paintMessages();
      } catch {
        /* private-mode storage can be unavailable */
      }
    }

    persist() {
      if (!this.config.persistSession) return;
      try {
        localStorage.setItem(
          this.storageKey,
          JSON.stringify({
            messages: this.messages.slice(-20),
            lastActivityAt: Date.now(),
          }),
        );
      } catch {
        /* optional persistence */
      }
    }

    migrateLegacySession() {
      if (!this.config.persistSession) return;
      try {
        const raw =
          localStorage.getItem(this.storageKey) || sessionStorage.getItem(this.storageKey);
        if (!raw || localStorage.getItem(`${this.storageKey}:session`)) return;
        const saved = JSON.parse(raw);
        const sessionId = typeof saved.chatId === "string" ? saved.chatId : saved.sessionId;
        if (
          /^[0-9A-Za-z]{27}$/.test(sessionId || "") &&
          typeof saved.resumeToken === "string" &&
          saved.resumeToken.length >= 32
        ) {
          localStorage.setItem(
            `${this.storageKey}:session`,
            JSON.stringify({
              sessionId,
              resumeToken: saved.resumeToken,
              lastActivityAt: Number(saved.lastActivityAt) || Date.now(),
            }),
          );
        }
      } catch {
        /* optional migration */
      }
    }

    async hydrateSession() {
      if (!this.runtime) return;
      try {
        const rows = await this.runtime.hydrate();
        if (!rows.length) {
          this.persist();
          return;
        }
        this.messages = rows
          .filter((row) => row?.role === "user" || row?.role === "assistant")
          .map((row) => {
            if (row.role === "user") return { role: "user", text: visibleUserText(row.content) };
            return {
              role: "assistant",
              ...this.normalizeAnswer({
                output: row.content,
                executionId: row.executionId || row.metadata?.execution_id,
              }),
            };
          })
          .slice(-20);
        this.persist();
        this.paintMessages();
      } catch {
        /* unavailable history starts fresh */
      }
    }

    async send(content) {
      if (this.busy) return;
      // Nothing leaves the browser before the shopper accepts the legal notice;
      // the shell only renders the composer and quick prompts once they have.
      if (!this.hasLegalConsent()) return;
      this.toggle(true);
      if (!navigator.onLine) {
        this.emit("promptrails:error", { code: "offline" });
        return;
      }
      if (!this.ready) await this.loadCatalog();
      // Credential installation can rebuild the runtime and replace the
      // hydration promise. Wait for initialization first, then the current
      // hydration, before inserting the new turn so a late restore cannot
      // replace the question and its streamed draft.
      //
      // A failed prewarm (token/session/`/session`) must NOT reject here: the
      // form has already cleared the input, so throwing would drop the shopper's
      // message with no bubble. Swallow it and fall through to the request path,
      // which surfaces a proper error bubble with retry.
      try {
        if (this.initializationPromise) await this.initializationPromise;
        await this.hydrationPromise;
      } catch {
        // Swallow: the request path below surfaces the real failure as an error
        // bubble with retry. Rethrowing here would drop the message silently.
      }
      const precedingLocale = this.replyLocale ?? this.config.locale;
      this.messages.push({ role: "user", text: content });
      this.busy = true;
      this.activeTools.clear();
      this.paintMessages();
      this.setTyping(true);
      let draft = null;
      try {
        const result = this.runtime
          ? await this.askPromptRails(content, (chunk, reset = false) => {
              if (!draft) {
                draft = { role: "assistant", text: "", products: [], quickReplies: [] };
                this.messages.push(draft);
              }
              draft.text = reset ? chunk : draft.text + chunk;
              this.setTyping(false);
              this.paintMessages();
            })
          : await this.localAnswer(content);
        if (this.config.conversationLocalization) {
          result.presentationLocale = storefrontLanguage(
            result.text,
            storefrontLanguage(content, precedingLocale),
          );
        }
        if (draft) Object.assign(draft, result);
        else this.messages.push({ role: "assistant", ...result });
      } catch (error) {
        const failed = {
          role: "assistant",
          error: true,
          text: this.errorMessage(error),
          products: [],
          quickReplies: [this.labels.retry],
        };
        if (draft) Object.assign(draft, failed);
        else this.messages.push(failed);
      } finally {
        this.busy = false;
        this.activeTools.clear();
        this.setTyping(false);
        this.persist();
        this.paintMessages();
      }
    }

    async askPromptRails(customerMessage, onContent) {
      if (!this.runtime) throw new Error("Chat runtime is not configured.");
      const pageContext =
        typeof this.contextProvider === "function" ? await this.contextProvider() : {};
      const context = {
        title: document.title,
        path: location.pathname,
        ...pageContext,
        ...this.context,
      };
      let finalOutput;
      let ui;
      let executionId = "";
      let agentFailed = false;
      let streamedContent = "";
      try {
        for await (const event of this.runtime.sendMessageStream({
          content: customerMessage,
          context,
        })) {
          if (event.type === "error") {
            agentFailed = true;
            throw new Error(event.error || "Agent could not respond.");
          }
          if (event.type === "execution") executionId = event.executionId || "";
          if (event.type === "content" && event.content) {
            streamedContent += event.content;
            onContent?.(event.content);
          }
          if (event.type === "tool_start") this.startToolActivity(event.toolCallId, event.toolName);
          if (event.type === "tool_end") this.endToolActivity(event.toolCallId, event.toolName);
          if (event.type === "ui") ui = event.ui;
          if (event.type === "done") finalOutput = event.output;
        }
        if (finalOutput === undefined) throw new Error("Agent response did not complete.");
        const answer = this.normalizeAnswer({ output: finalOutput, ui, executionId });
        if (!answer.text && streamedContent) answer.text = streamedContent;
        return answer;
      } catch (error) {
        if (error?.status === 403) {
          await this.runtime.newSession();
          onContent?.("", true);
          return this.askPromptRails(customerMessage, onContent);
        }
        // The stream delivered a complete answer before it threw (a late
        // transport error): use it instead of polling for what we already have.
        if (finalOutput !== undefined) {
          return this.normalizeAnswer({ output: finalOutput, ui, executionId });
        }
        const recovered =
          executionId && !agentFailed ? await this.recoverAnswer(executionId, ui) : null;
        if (recovered) return recovered;
        throw error;
      }
    }

    // A dropped stream does not stop the run: the execution carries on and its
    // answer is saved to the chat session, so read it back from there before
    // telling the shopper the assistant is unreachable.
    // A request that stalls instead of failing is cut off at the deadline too.
    async recoverAnswer(executionId, ui) {
      const deadline = Date.now() + ANSWER_RECOVERY_WINDOW_MS;
      const wait = (ms) => new Promise((resolve) => window.setTimeout(resolve, ms));
      // Stop one poll short of the deadline so the last request always has a
      // non-zero window to resolve in rather than racing an expired timer.
      while (Date.now() + ANSWER_RECOVERY_POLL_MS < deadline) {
        await wait(ANSWER_RECOVERY_POLL_MS);
        let rows;
        try {
          rows = await Promise.race([
            this.runtime.listMessages({ tail: true }),
            wait(Math.max(0, deadline - Date.now())).then(() => null),
          ]);
        } catch (error) {
          // A revoked or expired session will never return the row; stop.
          if (error?.status === 403 || error?.status === 404) return null;
          continue; // transient (offline, 5xx); try again
        }
        if (!rows) break; // null = hit the deadline mid-request
        const row = Array.isArray(rows)
          ? rows.find(
              (message) => message.role === "assistant" && message.executionId === executionId,
            )
          : null;
        if (row) {
          // A failed run's error row must surface as the localised error with a
          // retry, not be rendered as the answer.
          if (row.metadata?.error) return null;
          return this.normalizeAnswer({ output: row.content, ui, executionId });
        }
      }
      return null;
    }

    normalizeAnswer(result) {
      let value = result?.output ?? result;
      if (value && typeof value === "object" && "content" in value) value = value.content;
      if (value && typeof value === "object" && "output" in value) value = value.output;
      if (typeof value === "string") {
        const candidate = value
          .replace(/^```(?:json)?\s*/i, "")
          .replace(/\s*```$/, "")
          .trim();
        try {
          value = JSON.parse(candidate);
        } catch {
          value = { message: plainText(value) };
        }
      }
      if (!value || typeof value !== "object") value = { message: plainText(value) };
      const genericUI = normalizeChatUI(result?.ui) || normalizeChatUI(value.ui);
      const resources = genericUI
        ? genericUI.resources.filter((resource) => resource.kind === "product")
        : [];
      const statusCards = genericUI
        ? genericUI.resources
            .filter((resource) => ["order", "order_tracking", "status"].includes(resource.kind))
            .map((resource) => ({ id: resource.id, kind: resource.kind, ...resource.attributes }))
            .slice(0, 3)
        : [];
      const requested = resources.length
        ? resources
        : Array.isArray(value.products)
          ? value.products
          : Array.isArray(value.urunler)
            ? value.urunler
            : [];
      const actions = genericUI?.actions || [];
      const messageWithActions = extractTextActions(
        value.message ?? value.mesaj ?? value.answer ?? "Seçkiden birkaç alternatif hazırladım.",
        this.config.allowedActionOrigins,
        this.labels,
        this.config.conversationLocalization,
      );
      const standaloneActions = actions
        .filter((action) => !action.resourceId && action.kind === "resource.open")
        .map((action) => {
          const url = allowedActionUrl(
            action.payload?.url ?? action.payload?.href,
            this.config.allowedActionOrigins,
          );
          if (!url) return null;
          return {
            url,
            label: actionLabel(url, action.label, this.labels),
            ...(this.config.conversationLocalization && !boundedText(action.label, 80)
              ? { localizeLabel: true }
              : {}),
          };
        })
        .filter(Boolean);
      const messageActions = [...standaloneActions, ...messageWithActions.actions]
        .filter(
          (action, index, all) =>
            all.findIndex((candidate) => candidate.url === action.url) === index,
        )
        .slice(0, 3);
      const products = requested
        .map((entry) => {
          const id = boundedText(
            typeof entry === "string" ? entry : (entry.id ?? entry.product_id),
            160,
          );
          const attributes =
            entry?.attributes && typeof entry.attributes === "object" ? entry.attributes : entry;
          const product =
            this.config.productSource === "response"
              ? responseProduct(entry)
              : this.catalog.find((item) => String(item.id) === id);
          const resourceActions = actions.filter((action) => String(action.resourceId) === id);
          const viewAction = resourceActions.find((action) => action.kind === "resource.open");
          const addAction = resourceActions.find((action) => action.kind === "cart.add");
          const implicitCartAction =
            this.config.implicitCartAction &&
            Boolean(product?.variantId) &&
            product?.selectedVariantIdProvided === true &&
            product?.stockKnown === true &&
            product?.inStock === true;
          return product
            ? {
                ...product,
                reason: plainText(
                  attributes.reason ?? attributes.neden ?? "Size uygun bir seçenek.",
                ),
                canView: !genericUI || Boolean(viewAction),
                canAdd:
                  (!genericUI || Boolean(addAction) || implicitCartAction) &&
                  product.inStock !== false,
                viewLabel: this.labels.view,
                addLabel: this.labels.add,
              }
            : null;
        })
        .filter(Boolean)
        .slice(0, this.config.maxProductCards);
      return {
        text: messageWithActions.text,
        actions: messageActions,
        products,
        statusCards,
        quickReplies: genericUI
          ? genericUI.suggestions
              .map((item) => ({ label: plainText(item.label), value: plainText(item.value) }))
              .slice(0, 3)
          : (value.quick_replies ?? value.hizli_yanitlar ?? [])
              .filter((item) => typeof item === "string")
              .slice(0, 3),
        executionId: String(result?.executionId ?? ""),
      };
    }

    async localAnswer(message) {
      const normalized = message.toLocaleLowerCase("tr-TR");
      const budget = Number(
        normalized.match(/(?:altında|kadar|bütçe.{0,8})([\d.]+)/)?.[1]?.replaceAll(".", ""),
      );
      const words = normalized
        .replace(/[^a-zçğıöşü0-9 ]/gi, " ")
        .split(/\s+/)
        .filter((word) => word.length > 2);
      let pool = this.catalog;
      if (/elbise/.test(normalized))
        pool = pool.filter((product) => /elbise/i.test(product.category));
      else if (/çanta/.test(normalized))
        pool = pool.filter((product) => /çanta/i.test(product.category));
      else if (/ayakkabı|ayakkabi|loafer|topuk/.test(normalized))
        pool = pool.filter((product) => /ayakkabı/i.test(product.category));
      else if (/palto|trençkot|trenc|blazer|dış giyim/.test(normalized))
        pool = pool.filter((product) => /dış giyim/i.test(product.category));
      const ranked = pool
        .map((product) => {
          const text = [
            product.name,
            product.category,
            product.description,
            product.material,
            ...(product.tags || []),
            ...(product.colors || []),
          ]
            .join(" ")
            .toLocaleLowerCase("tr-TR");
          let score = words.reduce((total, word) => total + (text.includes(word) ? 3 : 0), 0);
          if (/davet|gece|nikah|özel/.test(normalized) && /elbise/.test(text)) score += 8;
          if (/günlük|rahat|ofis/.test(normalized) && /blazer|pantolon|gömlek/.test(text))
            score += 6;
          if (/çanta/.test(normalized) && /çanta/.test(text)) score += 9;
          if (budget && product.price > budget) score -= 20;
          return { ...product, score };
        })
        .filter((product) => !budget || product.price <= budget)
        .sort((a, b) => b.score - a.score || a.price - b.price)
        .slice(0, 3);
      return {
        text: ranked.length
          ? "Tarzınıza ve ihtiyacınıza uyabilecek bu parçaları seçtim. İlk önerim özellikle dengeli formuyla güçlü bir başlangıç."
          : "Bu bütçede eşleşen bir parça bulamadım; aralığı biraz genişletmek ister misiniz?",
        products: ranked.map((product) => ({
          ...product,
          reason: /davet/.test(normalized)
            ? "Zarif silueti davet görünümüne çok uygun."
            : "Zamansız formu farklı parçalarla kolayca birleşir.",
        })),
        quickReplies: ["Daha sade seçenekler", "Sadece siyah göster", "Beden konusunda yardım"],
      };
    }

    errorMessage(error) {
      const message = error instanceof Error ? error.message : "Bağlantı kurulamadı.";
      if (/origin|cors/i.test(message))
        return "Bu mağaza alan adı henüz agent'ın izinli origin listesinde değil. Mağaza yöneticisi PromptRails ayarlarını kontrol etmeli.";
      if (/429|credits|billing|rate limit/i.test(message))
        return "Stil danışmanımız şu anda yoğun. Lütfen kısa bir süre sonra yeniden deneyin.";
      return "Şu anda stil danışmanımıza ulaşamıyoruz. Lütfen biraz sonra yeniden deneyin.";
    }

    startToolActivity(id, name) {
      if (!this.config.showToolActivity) return;
      const key = String(id || name || `tool-${this.activeTools.size + 1}`);
      this.activeTools.set(key, String(name || ""));
      this.setTyping(true, this.config.toolLabels[name] || this.labels.toolWorking, "running");
    }

    endToolActivity(id, name) {
      if (!this.config.showToolActivity) return;
      this.activeTools.delete(String(id || name || ""));
      const remaining = [...this.activeTools.values()].at(-1);
      if (remaining !== undefined) {
        this.setTyping(
          true,
          this.config.toolLabels[remaining] || this.labels.toolWorking,
          "running",
        );
        return;
      }
      this.setTyping(true, this.labels.toolComplete, "complete");
    }

    setTyping(visible, text = "", state = "thinking") {
      const element = this.root.querySelector(".typing");
      if (element) {
        if (visible && !this.activityStartedAt) {
          this.activityStartedAt = Date.now();
          if (this.config.showActivityDuration) {
            window.clearInterval(this.activityTimer);
            this.activityTimer = window.setInterval(() => this.updateActivityElapsed(), 1_000);
          }
        }
        if (!visible) {
          window.clearInterval(this.activityTimer);
          this.activityTimer = 0;
          this.activityStartedAt = 0;
        }
        element.hidden = !visible;
        element.classList.toggle("is-finalizing", visible && state === "complete");
        const label = element.querySelector("em");
        if (label)
          label.textContent = text || `${this.config.assistantName} ${this.labels.thinking}`;
        this.updateActivityElapsed();
      }
      this.scroll();
    }

    updateActivityElapsed() {
      const elapsed = this.root.querySelector(".typing time");
      if (!elapsed || !this.activityStartedAt) return;
      elapsed.textContent = `${Math.max(0, Math.floor((Date.now() - this.activityStartedAt) / 1_000))} sn`;
    }

    cartButtonLabels(button) {
      const locale = this.config.conversationLocalization
        ? button.closest(".cart-drawer, .message")?.lang
        : "";
      return locale ? this.labelsFor(locale) : this.labels;
    }

    cartConfirmed(event) {
      const id = event.detail?.productId;
      window.clearTimeout(this.cartTimers.get(id));
      this.cartTimers.delete(id);
      const button = this.root.querySelector(`[data-add="${CSS.escape(String(id))}"]`);
      if (button) {
        button.textContent = this.cartButtonLabels(button).added;
        button.disabled = false;
      }
    }

    cartFailed(event) {
      const id = event.detail?.productId;
      window.clearTimeout(this.cartTimers.get(id));
      this.cartTimers.delete(id);
      const button = this.root.querySelector(`[data-add="${CSS.escape(String(id))}"]`);
      if (button) {
        button.textContent = button.dataset.idleLabel || this.cartButtonLabels(button).cartFailed;
        button.disabled = false;
      }
    }

    async submitFeedback(messageIndex, value) {
      const message = this.messages[messageIndex];
      if (!message?.executionId || !this.runtime || ![-1, 1].includes(value)) return;
      message.feedback = value;
      this.persist();
      this.paintMessages();
      try {
        await this.runtime.submitFeedback(message.executionId, value);
        this.emit("promptrails:feedback", { executionId: message.executionId, value });
      } catch {
        delete message.feedback;
        this.persist();
        this.paintMessages();
      }
    }

    paintMessages() {
      const target = this.root.querySelector(".messages");
      if (!target) return;
      this.root
        .querySelector(".conversation")
        ?.classList.toggle("has-messages", this.messages.length > 0);
      let lastLocale;
      target.innerHTML = this.messages
        .map((message, index) => {
          if (message.role === "user")
            return `<article class="message user"><p>${safe(message.text)}</p></article>`;
          const locale = this.messageLocale(message, index, lastLocale);
          if (locale) lastLocale = locale;
          return `<article class="message assistant" part="message assistant-message"${locale ? ` lang="${safe(locale)}"` : ""}><span class="mini-avatar">${safe(this.config.assistantMark)}</span><div><div class="markdown">${renderChatMarkdown(message.text)}</div>${this.actionMarkup(message.actions, locale)}${this.productMarkup(message.products, locale)}${this.statusMarkup(message.statusCards, locale)}${this.quickMarkup(message.quickReplies)}${this.feedbackMarkup(message, index, locale)}</div></article>`;
        })
        .join("");
      this.syncReplyLocale(lastLocale);
      this.bind();
      this.scroll(this.messages.at(-1)?.role === "assistant" ? "message" : "bottom");
      this.announceRecommendations();
    }

    syncReplyLocale(locale) {
      if (this.getAttribute("conversation-localization") !== "true") return;
      this.replyLocale = locale ?? this.config.locale;
      if (this.shellCopyLocale === this.replyLocale) return;
      this.shellCopyLocale = this.replyLocale;
      const labels = this.labels;
      const select = (selector) => this.root.querySelector(selector);
      // Preserve the dot and footer mark, and keep the fixed-language shell markup unchanged.
      const online = select(".panel header small")?.lastChild;
      if (online) online.nodeValue = ` ${labels.online}`;
      const footer = select(".panel > footer")?.lastChild;
      if (footer)
        footer.nodeValue = ` ${labels.poweredBy}${this.configured ? "" : ` · ${labels.demo}`}`;
      for (const [selector, copy] of [
        [".offline", labels.offline],
        [".composer label", labels.message],
        // The session-rating dialog is rendered once by renderShell and only
        // revealed later, so its copy must follow the reply language too.
        [".session-rating h2", labels.ratingTitle],
        [".session-rating p", labels.ratingHint],
        [".session-rating-skip", labels.ratingSkip],
      ]) {
        const node = select(selector);
        if (node) node.textContent = copy;
      }
      select(".session-rating-options")?.setAttribute("aria-label", labels.ratingHint);
      for (const [selector, copy] of [
        [".launcher", labels.open],
        [".new-chat", labels.newChat],
        [".close", labels.close],
        [".composer button", labels.send],
      ]) {
        select(selector)?.setAttribute("aria-label", copy);
      }
      select(".new-chat")?.setAttribute("title", labels.newChat);
      const placeholder = this.config.placeholder;
      const generic = /^(?:Nasıl yardımcı olabilirim\?|Nasıl bir parça arıyorsunuz\?)$/i.test(
        placeholder,
      );
      select(".composer textarea")?.setAttribute(
        "placeholder",
        generic && this.replyLocale.startsWith("en") ? "How can I help?" : placeholder,
      );
    }

    // Fire promptrails:product-recommended once per product the assistant has
    // surfaced this session. paintMessages re-renders on every update, so the
    // Set (reset on a new session) keeps a product from re-announcing on repaint.
    announceRecommendations() {
      for (const message of this.messages) {
        if (message.role !== "assistant") continue;
        for (const product of message.products || []) {
          if (!product?.id || this.recommendedProducts.has(product.id)) continue;
          this.recommendedProducts.add(product.id);
          this.emit("promptrails:product-recommended", {
            productId: String(product.id),
            ...(product.slug ? { slug: product.slug } : {}),
            ...(product.name ? { name: product.name } : {}),
          });
        }
      }
    }

    messageLocale(message, index, previousLocale) {
      if (this.getAttribute("conversation-localization") !== "true") return undefined;
      if (message.presentationLocale === "tr-TR" || message.presentationLocale === "en-US") {
        return message.presentationLocale;
      }
      const previous = this.messages[index - 1];
      const fallback = storefrontLanguage(
        previous?.role === "user" ? previous.text : "",
        previousLocale ?? this.config.locale,
      );
      return storefrontLanguage(message.text, fallback);
    }

    productMarkup(products = [], messageLocale) {
      if (!products.length) return "";
      const { currency, productPriceDisplay, productCardMode } = this.config;
      const locale = messageLocale || this.config.locale;
      const labels = this.labelsFor(locale);
      const categoryLabel = (value) =>
        messageLocale ? storefrontCategory(value, messageLocale) : value;
      const viewLabel = (product) => (!messageLocale && product.viewLabel) || labels.view;
      const addLabel = (product) => (!messageLocale && product.addLabel) || labels.add;
      const offerLabel = (label) => {
        const visible = storefrontOfferLabel(label, messageLocale);
        return productPriceDisplay && hasMultiBuyCondition(visible)
          ? visible
          : `${labels.multiBuy} · ${visible}`;
      };
      const exactTRY = productPriceDisplay && currency === "TRY" && /^tr(?:-|$)/i.test(locale);
      const money = new Intl.NumberFormat(
        locale,
        exactTRY
          ? { minimumFractionDigits: 2, maximumFractionDigits: 2 }
          : {
              style: "currency",
              currency,
              ...(productPriceDisplay ? {} : { maximumFractionDigits: 0 }),
            },
      );
      const formatMoney = (amount) =>
        exactTRY ? `${money.format(amount)} TL` : money.format(amount);
      const offerMoney =
        !productPriceDisplay && products.some((product) => product.multiBuyPromotion)
          ? new Intl.NumberFormat(locale, {
              style: "currency",
              currency,
              minimumFractionDigits: 0,
            })
          : null;
      const priceMarkup = (product) => {
        const breakdown = productPriceDisplay ? product.cartPriceBreakdown : null;
        const price = breakdown?.price ?? product.price;
        const compareAt = breakdown?.compareAt ?? product.compareAt;
        const label = breakdown ? "" : product.promotionLabel;
        return `${label ? `<span class="promotion-label">${safe(storefrontOfferLabel(label, messageLocale))}</span>` : ""}<div class="price${productPriceDisplay ? " price-storefront" : ""}">${compareAt > price ? `<del>${formatMoney(Number(compareAt) || 0)}</del>` : ""}<strong>${formatMoney(Number(price) || 0)}</strong></div>${breakdown ? `<div class="cart-promotion" part="cart-promotion"><span>${safe(storefrontOfferLabel(breakdown.label, messageLocale))}</span> <strong>${formatMoney(breakdown.discountedPrice)}</strong></div>` : ""}`;
      };
      const summary = productCardMode === "summary";
      const cards = `<div class="recommendations-list${summary ? " is-summary" : ""}">${products
        .map(
          (
            product,
          ) => `<article class="recommendation${summary ? " is-summary" : ""}${plainText(product.name).length > 28 ? " has-long-title" : ""}" part="card product-card">
        ${
          product.canView === false
            ? `<div class="recommendation-image" role="img" aria-label="${safe(product.name)}" style="background-image:url('${safe(mediaUrl(product.imageUrl))}');background-position:${slotPosition[product.imageSlot] || "center"};background-size:${Number.isInteger(product.imageSlot) ? "400% 200%" : "cover"}"></div>`
            : `<button type="button" class="recommendation-image product-image-link" data-view="${safe(product.slug)}" data-product-id="${safe(product.id)}" aria-label="${safe(`${product.name} ${viewLabel(product)}`)}" style="background-image:url('${safe(mediaUrl(product.imageUrl))}');background-position:${slotPosition[product.imageSlot] || "center"};background-size:${Number.isInteger(product.imageSlot) ? "400% 200%" : "cover"}"></button>`
        }
        ${summary && product.canAdd !== false && product.inStock !== false ? `<button type="button" class="product-add-trigger" data-cart-drawer-open="${safe(product.id)}" aria-label="${safe(`${product.name} ${addLabel(product)}`)}">＋</button>` : ""}
        <div class="recommendation-copy"><small>${safe(categoryLabel(product.category))}</small><h3>${product.canView === false ? safe(product.name) : `<button type="button" class="product-title" data-view="${safe(product.slug)}" data-product-id="${safe(product.id)}">${safe(product.name)}</button>`}</h3>${priceMarkup(product)}${product.multiBuyPromotion ? `<div class="multi-buy-promotion${productPriceDisplay ? " storefront-offer" : ""}" part="multi-buy-promotion"><span>${safe(offerLabel(product.multiBuyPromotion.label))}</span> <strong>${offerMoney ? offerMoney.format(product.multiBuyPromotion.discountedPrice) : formatMoney(product.multiBuyPromotion.discountedPrice)}</strong></div>` : ""}<p>${safe(product.reason)}</p></div>
        ${
          !summary && (product.sizes?.length || product.colors?.length)
            ? `<div class="variants">
          ${product.sizes?.length === 1 ? `<label><span>${safe(labels.size)}</span><output class="variant-locked">${safe(product.sizes[0])}</output></label>` : product.sizes?.length ? `<label><span>${safe(labels.size)}</span><select data-variant="size" data-product-id="${safe(product.id)}">${product.sizes.map((size) => `<option value="${safe(size)}"${size === product.selectedSize ? " selected" : ""}>${safe(size)}</option>`).join("")}</select></label>` : ""}
          ${product.colors?.length === 1 ? `<label><span>${safe(labels.color)}</span><output class="variant-locked">${safe(product.colors[0])}</output></label>` : product.colors?.length ? (this.config.colorPicker === "swatches" ? `<label class="color-picker"><span>${safe(labels.color)} · <output class="swatch-value">${safe(product.selectedColor || product.colors[0])}</output></span><span class="color-swatches" role="group" aria-label="${safe(labels.color)}">${product.colors.map((color) => `<button type="button" data-color-value="${safe(color)}" data-product-id="${safe(product.id)}" aria-label="${safe(color)}" aria-pressed="${color === (product.selectedColor || product.colors[0])}" style="--swatch:${colorSwatch(color)}"></button>`).join("")}</span></label>` : `<label><span>${safe(labels.color)}</span><select data-variant="color" data-product-id="${safe(product.id)}">${product.colors.map((color) => `<option value="${safe(color)}"${color === product.selectedColor ? " selected" : ""}>${safe(color)}</option>`).join("")}</select></label>`) : ""}
          ${this.config.showQuantity ? `<label><span>${safe(labels.quantity)}</span><select data-variant="quantity" data-product-id="${safe(product.id)}"><option>1</option><option>2</option><option>3</option></select></label>` : ""}
        </div>`
            : ""
        }
        ${
          summary
            ? ""
            : `<div class="recommendation-actions">
          ${product.canView === false ? "" : `<button type="button" class="view" data-view="${safe(product.slug)}" data-product-id="${safe(product.id)}">${safe(viewLabel(product))}</button>`}
          ${product.canAdd === false || product.inStock === false ? "" : `<button type="button" class="add" data-add="${safe(product.id)}">${safe(addLabel(product))}</button>`}
        </div>`
        }
      </article>`,
        )
        .join("")}</div>`;
      if (!summary || products.length < 2) return cards;
      return `<div class="recommendations-carousel">${cards}<div class="recommendation-nav" role="group" aria-label="${safe(labels.products)}"><button type="button" data-carousel-step="-1" aria-label="${safe(labels.previousProducts)}">←</button><button type="button" data-carousel-step="1" aria-label="${safe(labels.nextProducts)}">→</button></div></div>`;
    }

    statusMarkup(cards = [], locale) {
      if (!cards.length) return "";
      const labels = this.labelsFor(locale);
      return `<div class="status-cards">${cards.map((card) => `<article class="status-card" part="card status-card"><small>${safe(card.kind === "order_tracking" ? labels.shipping : labels.order)}</small><h3>${safe(card.title || card.order_number || card.id)}</h3><p>${safe(card.message || card.status || "")}</p>${card.tracking_code ? `<strong>${safe(card.tracking_code)}</strong>` : ""}${card.estimated_delivery ? `<time>${safe(card.estimated_delivery)}</time>` : ""}</article>`).join("")}</div>`;
    }

    actionMarkup(actions = [], locale) {
      const label = (action) =>
        locale && action.localizeLabel
          ? actionLabel(action.url, "", this.labelsFor(locale))
          : action.label;
      return actions.length
        ? `<div class="message-actions">${actions.map((action) => `<a part="action standalone-action" href="${safe(action.url)}" target="_blank" rel="noopener noreferrer" data-action-url="${safe(action.url)}">${safe(label(action))} <span aria-hidden="true">↗</span></a>`).join("")}</div>`
        : "";
    }

    quickMarkup(items = []) {
      return items.length
        ? `<div class="quick">${items
            .map((item) => {
              const label = typeof item === "string" ? item : item?.label;
              const value = typeof item === "string" ? item : item?.value;
              return label && value
                ? `<button type="button" data-quick="${safe(value)}">${safe(label)}</button>`
                : "";
            })
            .join("")}</div>`
        : "";
    }

    feedbackMarkup(message, index, locale) {
      if (!message.executionId || !this.configured) return "";
      const labels = this.labelsFor(locale);
      return `<div class="feedback" aria-label="${safe(labels.feedback)}">
        <span>${safe(labels.feedback)}</span>
        <button type="button" data-feedback="1" data-message-index="${index}" aria-label="${safe(labels.helpful)}" aria-pressed="${message.feedback === 1}">${THUMB_UP_ICON}</button>
        <button type="button" data-feedback="-1" data-message-index="${index}" aria-label="${safe(labels.notHelpful)}" aria-pressed="${message.feedback === -1}">${THUMB_DOWN_ICON}</button>
      </div>`;
    }

    scroll(target = "bottom") {
      requestAnimationFrame(() => {
        const area = this.root.querySelector(".conversation");
        if (!area) return;
        if (target === "message") {
          const message = area.querySelector(".messages .message:last-child");
          area.scrollTop = message ? Math.max(0, message.offsetTop - 8) : area.scrollHeight;
          return;
        }
        area.scrollTop = area.scrollHeight;
      });
    }

    compactStyles() {
      return `
        .panel {
          width: min(396px, calc(100vw - 32px));
          height: min(640px, calc(100dvh - 48px));
          grid-template-rows: auto minmax(0, 1fr) repeat(3, auto);
        }
        .panel header { min-height: 64px; padding-block: 11px; }
        .panel-actions { gap: 3px !important; }
        .panel-actions button {
          width: 36px;
          height: 36px;
          padding: 0;
          border: 0;
          background: transparent;
          color: #fff;
          cursor: pointer;
          line-height: 1;
        }
        .new-chat { font-size: 24px; font-weight: 300; }
        .close { font-size: 28px; }
        .launcher i svg { width: 21px; height: 21px; fill: none; stroke: currentColor; stroke-width: 1.7; }
        .conversation { padding-inline: 14px; }
        .welcome-message { margin-top: 0; padding: 0 0 12px; border: 0; text-align: left; }
        .welcome-message > div > p { color: var(--pt-chat-text, #171715); }
        .message > p,
        .message.assistant .markdown {
          border: 1px solid var(--pt-chat-border, #e0dcd4);
          border-radius: 2px 13px 13px 13px;
          background: var(--pt-chat-surface, #fff);
          padding: 12px 14px;
          font-size: 12px;
        }
        .message.assistant .markdown p { margin: 0; }
        .message.assistant .markdown p + p,
        .message.assistant .markdown ul + p,
        .message.assistant .markdown ol + p { margin-top: 10px; }
        .message.assistant .markdown ul,
        .message.assistant .markdown ol { margin: 8px 0; padding-left: 20px; }
        .message.assistant .markdown li + li { margin-top: 6px; }
        .message.assistant .markdown a { color: inherit; text-underline-offset: 2px; }
        .message.assistant .markdown code { padding: 1px 4px; border-radius: 3px; background: #f1eee8; font: .92em ui-monospace, monospace; }
        .message.assistant .markdown pre { overflow-x: auto; margin: 9px 0 0; padding: 10px; border-radius: 5px; background: #252525; color: #fff; }
        .message.assistant .markdown pre code { padding: 0; background: transparent; color: inherit; }
        .recommendations-list { gap: 8px; }
        .recommendation {
          position: relative;
          grid-template-columns: 74px minmax(0, 1fr);
          gap: 8px 10px;
          padding: 9px;
        }
        .recommendation-image {
          width: 74px;
          height: 96px;
        }
        .recommendation h3 { margin-top: 2px; font-size: 13px; line-height: 1.22; }
        .recommendation h3 .product-title {
          display: -webkit-box;
          overflow: hidden;
          min-height: calc(2 * 1.22em);
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
          line-clamp: 2;
        }
        .price { display: flex; align-items: baseline; gap: 7px; }
        .price-storefront { flex-wrap: wrap; column-gap: 7px; row-gap: 2px; }
        .price-storefront > * { white-space: nowrap; }
        .price del { color: var(--pt-chat-muted, #68655f); font-size: 9px; }
        .promotion-label { display: block; margin: 4px 0 2px; color: var(--pt-chat-muted, #68655f); font-size: 9px; font-weight: 600; line-height: 1.25; }
        .cart-promotion { margin-top: 4px; color: var(--pt-chat-cart-promotion-color, #9b2828); font-size: 10px; line-height: 1.3; overflow-wrap: anywhere; }
        .cart-promotion strong { white-space: nowrap; }
        .multi-buy-promotion.storefront-offer { color: var(--pt-chat-cart-promotion-color, #9b2828); }
        .multi-buy-promotion { margin-top: 4px; color: var(--pt-chat-muted, #68655f); font-size: 10px; line-height: 1.3; overflow-wrap: anywhere; }
        .multi-buy-promotion strong { white-space: nowrap; }
        .recommendation-copy > p {
          display: -webkit-box;
          overflow: hidden;
          margin-top: 5px;
          -webkit-box-orient: vertical;
          -webkit-line-clamp: 2;
          line-clamp: 2;
        }
        .recommendation-actions {
          grid-column: 1 / -1;
          display: grid;
          grid-template-columns: 0.8fr 1.2fr;
          gap: 7px;
        }
        .recommendation-actions button {
          grid-column: auto;
          min-height: 31px;
        }
        .recommendations-list.is-summary {
          display: flex;
          align-items: stretch;
          gap: 9px;
          overflow-x: auto;
          overscroll-behavior-inline: contain;
          padding: 0 1px 7px;
          scroll-snap-type: inline mandatory;
          scrollbar-width: none;
        }
        .recommendations-list.is-summary::-webkit-scrollbar { display: none; }
        .recommendations-list.is-summary .recommendation {
          flex: 0 0 min(72%, 250px);
          scroll-snap-align: start;
        }
        .recommendations-list.is-summary .recommendation-copy > p { display: none; }
        .product-add-trigger {
          position: absolute;
          top: 78px;
          left: 56px;
          z-index: 1;
          display: grid;
          width: 26px;
          height: 26px;
          place-items: center;
          border: 0;
          background: var(--pt-chat-surface, #fff);
          color: var(--pt-chat-text, #171715);
          box-shadow: 0 1px 5px rgba(0, 0, 0, .12);
          font: 300 19px/1 inherit;
          cursor: pointer;
        }
        .product-add-trigger:focus-visible { outline: 1px solid var(--pt-accent); outline-offset: 1px; }
        .recommendation-nav {
          display: flex;
          justify-content: flex-end;
          gap: 6px;
          margin-top: 6px;
        }
        .recommendation-nav button {
          width: 32px;
          height: 32px;
          border: 1px solid var(--pt-chat-border, #d7d2c9);
          background: var(--pt-chat-surface, #fff);
          color: var(--pt-chat-text, #171715);
          font: 400 17px/1 inherit;
          cursor: pointer;
        }
        .recommendation-nav button:disabled { cursor: default; opacity: .28; }
        .recommendation-nav button:focus-visible { outline: 2px solid var(--pt-accent); outline-offset: 2px; }
        .message-actions { display: grid; gap: 7px; margin-top: 8px; }
        .message-actions a {
          min-height: 38px;
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 10px;
          padding: 9px 12px;
          border: 1px solid var(--pt-accent);
          background: var(--pt-accent);
          color: #fff;
          font: 600 10px/1.3 inherit;
          letter-spacing: .05em;
          text-decoration: none;
          text-transform: uppercase;
        }
        .message-actions a:hover { filter: brightness(1.08); }
        .message-actions a:focus-visible { outline: 2px solid var(--pt-accent); outline-offset: 2px; }
        .variants { grid-column: 1 / -1; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
        .variants label { display: grid; gap: 3px; color: #77736c; font-size: 8px; text-transform: uppercase; letter-spacing: .08em; }
        .variants select, .variant-locked { min-width: 0; height: 31px; border: 1px solid var(--pt-chat-border, #d7d2c9); background: var(--pt-chat-surface, #fff); color: var(--pt-chat-text, #171715); padding: 0 6px; font: 10px inherit; }
        .variant-locked { display: flex; align-items: center; color: var(--pt-chat-muted, #68655f); }
        .color-picker { grid-column: span 2; }
        .swatch-value { color: inherit; font: inherit; }
        .color-swatches { display: flex; flex-wrap: wrap; gap: 8px; padding-block: 3px; }
        .color-swatches button { width: 23px; height: 23px; padding: 0; border: 1px solid #aaa59d; border-radius: 50%; background: var(--swatch); cursor: pointer; box-shadow: inset 0 0 0 2px var(--pt-chat-surface, #fff); }
        .color-swatches button[aria-pressed="true"] { outline: 1px solid var(--pt-chat-text, #171715); outline-offset: 2px; }
        .status-cards { display: grid; gap: 8px; margin-top: 10px; }
        .status-card { display: grid; gap: 5px; padding: 12px; border: 1px solid var(--pt-chat-border, #d7d2c9); background: var(--pt-chat-surface, #fff); }
        .status-card small { color: var(--pt-chat-muted, #68655f); text-transform: uppercase; letter-spacing: .1em; font-size: 8px; }
        .status-card h3, .status-card p { margin: 0; }
        .status-card h3 { font: 400 16px/1.2 Georgia, serif; }
        .status-card p, .status-card time { color: var(--pt-chat-muted, #68655f); font-size: 10px; }
        .offline { margin: 8px 0; border: 1px solid #d8a52f; background: #fff8df; padding: 9px; color: #59420c; font-size: 10px; }
        .typing { position: relative; width: fit-content; max-width: calc(100% - 40px); min-height: 34px; padding: 9px 11px; border: 1px solid var(--pt-chat-border, #d7d2c9); background: var(--pt-chat-surface, #fff); }
        .typing::after { position: absolute; right: 0; bottom: -1px; left: 0; height: 2px; content: ""; background: linear-gradient(90deg, transparent, var(--pt-accent), transparent); background-size: 200% 100%; animation: activity-progress 1.4s linear infinite; }
        .typing em { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .typing time { flex: 0 0 auto; margin-left: 7px; color: var(--pt-chat-muted, #68655f); font: 600 8px/1 inherit; letter-spacing: .04em; }
        .typing.is-finalizing span { background: #54825a; }
        @keyframes activity-progress { to { background-position: -200% 0; } }
        button:focus-visible, select:focus-visible { outline: 2px solid color-mix(in srgb, var(--pt-accent) 70%, white); outline-offset: 2px; }
        .composer:focus-within { border-color: var(--pt-accent); }
        .composer textarea:focus-visible { outline: none; }
        .composer textarea { min-height: 47px; padding-block: 14px; }
        .cart-drawer-backdrop { position: absolute; inset: 0; z-index: 6; border: 0; background: rgba(17, 17, 15, .38); cursor: default; }
        .cart-drawer {
          position: absolute;
          right: 0;
          bottom: 0;
          left: 0;
          z-index: 7;
          max-height: min(72%, 470px);
          overflow-y: auto;
          border-top: 1px solid var(--pt-chat-border, #d7d2c9);
          background: var(--pt-chat-surface, #fff);
          padding: 8px 18px 18px;
          box-shadow: 0 -18px 45px rgba(0, 0, 0, .16);
        }
        .cart-drawer-handle { width: 42px; height: 3px; margin: 0 auto 12px; background: var(--pt-chat-border, #d7d2c9); }
        .cart-drawer-header { display: flex; align-items: start; justify-content: space-between; gap: 16px; }
        .cart-drawer-header small { color: var(--pt-chat-muted, #68655f); font-size: 8px; letter-spacing: .1em; text-transform: uppercase; }
        .cart-drawer-header h3 { margin: 3px 0 0; font: 500 14px/1.3 inherit; }
        .cart-drawer-header > button { flex: 0 0 auto; width: 36px; height: 36px; border: 0; background: transparent; color: inherit; font: 300 28px/1 inherit; cursor: pointer; }
        .cart-drawer fieldset { min-width: 0; margin: 18px 0 0; padding: 0; border: 0; }
        .cart-drawer legend, .drawer-quantity > span { margin-bottom: 8px; color: var(--pt-chat-text, #171715); font: 600 10px/1 inherit; letter-spacing: .08em; text-transform: uppercase; }
        .drawer-options { display: grid; grid-template-columns: repeat(auto-fit, minmax(52px, 1fr)); }
        .drawer-options button { min-height: 44px; border: 1px solid var(--pt-chat-border, #d7d2c9); border-right: 0; background: #fff; color: inherit; font: 500 11px/1 inherit; cursor: pointer; }
        .drawer-options button:last-child { border-right: 1px solid var(--pt-chat-border, #d7d2c9); }
        .drawer-options button[aria-pressed="true"] { background: var(--pt-accent); color: #fff; }
        .drawer-colors button { display: flex; align-items: center; justify-content: center; gap: 7px; }
        .drawer-colors i { width: 14px; height: 14px; border: 1px solid #aaa59d; border-radius: 50%; background: var(--swatch); }
        .drawer-quantity { display: grid; width: 92px; margin-top: 18px; }
        .drawer-quantity select { height: 42px; border: 1px solid var(--pt-chat-border, #d7d2c9); background: #fff; padding: 0 10px; color: inherit; font: 12px inherit; }
        .drawer-add { width: 100%; min-height: 46px; margin-top: 18px; border: 1px solid var(--pt-accent); background: var(--pt-accent); color: #fff; font: 600 10px/1 inherit; letter-spacing: .1em; text-transform: uppercase; cursor: pointer; }
        .drawer-add:disabled { cursor: not-allowed; opacity: .45; }
        .legal-consent { margin: 0 14px 8px; border: 1px solid var(--pt-chat-border, #d7d2c9); background: var(--pt-chat-surface, #fff); padding: 11px; }
        .legal-consent p { margin: 0 0 9px; color: var(--pt-chat-muted, #68655f); font-size: 9px; line-height: 1.45; }
        .legal-consent a { color: var(--pt-chat-text, #171715); text-underline-offset: 2px; }
        .legal-consent button { width: 100%; min-height: 34px; border: 1px solid var(--pt-accent); background: var(--pt-accent); color: #fff; cursor: pointer; font: 600 9px/1 inherit; letter-spacing: .08em; text-transform: uppercase; }
        .legal-summary { margin: -2px 14px 8px; color: var(--pt-chat-muted, #68655f); font-size: 8px; line-height: 1.4; text-align: center; }
        .legal-summary a { color: var(--pt-chat-text, #171715); text-underline-offset: 2px; }
        .feedback { display: flex; align-items: center; justify-content: flex-end; gap: 5px; margin-top: 7px; color: #77736c; font-size: 9px; }
        .feedback button { display: grid; place-items: center; width: 27px; height: 27px; padding: 0; border: 1px solid #d7d2c9; border-radius: 50%; background: #fff; color: #77736c; cursor: pointer; }
        .feedback button svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-linecap: round; stroke-linejoin: round; stroke-width: 1.5; }
        .feedback button[aria-pressed="true"] { border-color: #171715; background: #ebe7df; color: #171715; }
        .session-rating { position: absolute; z-index: 6; inset: 64px 0 0; display: grid; place-content: center; justify-items: center; gap: 24px; padding: 32px; background: var(--pt-chat-background, #f7f5f0); color: var(--pt-chat-text, #171715); text-align: center; }
        .session-rating h2 { margin: 0 0 7px; font: 500 23px/1.2 inherit; }
        .session-rating p { margin: 0; color: var(--pt-chat-muted, #68655f); font-size: 13px; }
        .session-rating-options { display: flex; gap: 8px; }
        .session-rating-options button { width: 48px; height: 48px; border: 1px solid var(--pt-chat-border, #d7d2c9); background: var(--pt-chat-surface, #fff); color: inherit; font: 600 16px inherit; cursor: pointer; }
        .session-rating-options button:hover, .session-rating-options button:focus-visible { border-color: var(--pt-accent); outline: 2px solid transparent; box-shadow: 0 0 0 2px var(--pt-accent); }
        .session-rating-skip { border: 0; background: transparent; color: var(--pt-chat-muted, #68655f); font: 500 12px inherit; text-decoration: underline; text-underline-offset: 3px; cursor: pointer; }
        @media (max-width: 560px) {
          .session-rating { inset: calc(60px + env(safe-area-inset-top)) 0 0; }
          .panel {
            position: fixed !important;
            inset: 0 !important;
            width: 100vw !important;
            height: 100dvh !important;
            max-height: 100dvh !important;
            border: 0 !important;
            box-shadow: none !important;
          }
          .panel header {
            min-height: calc(60px + env(safe-area-inset-top));
            padding: calc(10px + env(safe-area-inset-top)) max(16px, env(safe-area-inset-right)) 10px max(16px, env(safe-area-inset-left));
          }
          .panel header strong { font-size: 14px; }
          .panel-actions button { width: 44px; height: 44px; }
          .conversation {
            padding: 16px max(16px, env(safe-area-inset-right)) 18px max(16px, env(safe-area-inset-left));
            -webkit-overflow-scrolling: touch;
          }
          .quick { gap: 8px; }
          .quick.initial { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); padding: 0 0 16px; }
          .quick button { min-height: 44px; }
          .variants { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
          .variants select, .variant-locked { height: 44px; padding-inline: 10px; }
          .recommendation-actions button { min-height: 44px; }
          .composer {
            margin: 0 max(12px, env(safe-area-inset-right)) 8px max(12px, env(safe-area-inset-left));
            grid-template-columns: minmax(0, 1fr) 52px;
          }
          .composer textarea { min-height: 56px; max-height: 112px; padding: 17px 14px; }
          .composer button { width: 44px; height: 44px; margin: 0 5px 6px 0; }
          .cart-drawer { position: fixed; max-height: 66%; padding: 6px max(16px, env(safe-area-inset-right)) max(16px, calc(8px + env(safe-area-inset-bottom))) max(16px, env(safe-area-inset-left)); }
          .cart-drawer-handle { margin-bottom: 8px; }
          .cart-drawer-header h3 { font-size: 12px; }
          .cart-drawer fieldset { margin-top: 11px; }
          .drawer-options button { min-height: 40px; font-size: 11px; }
          .drawer-quantity { margin-top: 11px; }
          .drawer-quantity select { height: 38px; }
          .drawer-add { min-height: 44px; margin-top: 12px; font-size: 10px; }
          .legal-summary { margin-inline: 16px; font-size: 9px; }
          .panel > footer { padding-bottom: max(10px, env(safe-area-inset-bottom)); font-size: 9px; }
          .composer textarea, .variants select {
            font-size: 16px;
          }
        }
      `;
    }

    styles(accent) {
      return `:host{--pt-accent:var(--pt-chat-accent,${safe(accent)});position:fixed;right:var(--pt-chat-right,24px);bottom:var(--pt-chat-bottom,24px);z-index:var(--pt-chat-z-index,2147483000);font-family:var(--pt-chat-font-family,Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif);color:var(--pt-chat-text,#171715);line-height:1.45;contain:style;-webkit-text-size-adjust:100%;text-size-adjust:100%}:host *{box-sizing:border-box;min-width:0}[hidden]{display:none!important}.sr-only{position:absolute;width:1px;height:1px;clip:rect(0,0,0,0);overflow:hidden}.launcher{width:230px;min-height:64px;border:0;border-radius:2px;background:var(--pt-accent);color:#fff;display:flex;align-items:center;gap:12px;padding:10px 14px;box-shadow:0 15px 42px rgba(0,0,0,.25);cursor:pointer;text-align:left}.launcher-mark,.avatar,.mini-avatar{display:grid;place-items:center;border:1px solid currentColor;font-family:Georgia,serif}.launcher-mark{width:36px;height:36px;font-size:20px}.launcher span:nth-child(2){display:grid;flex:1}.launcher strong{font:600 12px/1.3 inherit;letter-spacing:.02em}.launcher small{font-size:10px;color:rgba(255,255,255,.65)}.launcher i{font-style:normal;font-size:20px}.panel{position:absolute;right:0;bottom:0;width:min(420px,calc(100vw - 32px));height:min(680px,calc(100dvh - 48px));max-height:calc(100dvh - 48px);background:#f7f5f0;border:1px solid #d7d2c9;box-shadow:0 24px 70px rgba(0,0,0,.27);display:none;grid-template-rows:auto minmax(0,1fr) auto auto;overflow:hidden}.panel.is-open{display:grid}.panel header{background:var(--pt-accent);color:#fff;min-height:72px;padding:13px 17px;display:flex;justify-content:space-between;align-items:center}.panel header>div{display:flex;gap:12px;align-items:center}.avatar{width:38px;height:38px;font-size:20px}.panel header p{display:grid;margin:0}.panel header strong{font-family:Georgia,serif;font-size:16px;font-weight:400}.panel header small{font-size:10px;color:rgba(255,255,255,.68);margin-top:3px}.panel header small i{display:inline-block;width:6px;height:6px;border-radius:50%;background:#87bd8b;margin-right:4px}.close{border:0;background:transparent;color:#fff;font-size:29px;line-height:1;cursor:pointer}.conversation{min-height:0;overflow-y:auto;overflow-x:hidden;overscroll-behavior:contain;padding:22px 18px 14px;scrollbar-width:thin}.conversation.has-messages{padding-top:8px}.conversation.has-messages .welcome,.conversation.has-messages .quick.initial{display:none}.welcome{text-align:center;border-bottom:1px solid #dfdbd3;padding:4px 15px 20px}.welcome-mark{display:grid;place-items:center;margin:0 auto 11px;border:1px solid #171715;width:40px;height:40px;font:22px Georgia,serif}.welcome h2{font:400 27px/1.1 Georgia,serif;margin:0 0 9px}.welcome p{font-size:12px;color:#65635f;margin:0}.quick{display:flex;flex-wrap:wrap;gap:7px;margin-top:12px}.quick.initial{justify-content:center;padding:4px 0 15px}.quick button{border:1px solid #cbc6bd;background:#fff;border-radius:20px;padding:8px 11px;font:500 10px inherit;cursor:pointer;color:#3c3b38}.quick button:hover{border-color:#171715}.message{margin:12px 0;overflow-wrap:anywhere}.message>p,.message.assistant>div>p{margin:0;padding:12px 14px;font-size:13px;white-space:pre-line}.message.user{display:flex;justify-content:flex-end}.message.user>p{background:var(--pt-accent);color:#fff;max-width:82%;border-radius:13px 13px 2px 13px}.message.assistant{display:grid;grid-template-columns:25px minmax(0,1fr);gap:8px;align-items:start}.message.assistant>div>p{background:#fff;border:1px solid #e0dcd4;border-radius:2px 13px 13px 13px}.mini-avatar{width:25px;height:25px;font:13px Georgia,serif}.recommendations-list{display:grid;gap:10px;margin-top:10px}.recommendation{background:#fff;border:1px solid #dcd7ce;padding:10px;display:grid;grid-template-columns:86px minmax(0,1fr);gap:9px}.recommendation-image{width:86px;height:112px;background-repeat:no-repeat;background-color:#ddd6cc}.product-image-link{display:block;grid-column:auto;min-height:0;padding:0;border:0;border-radius:0;appearance:none}.recommendation h3{font:400 16px/1.15 Georgia,serif;margin:3px 0}.product-title{display:block;width:100%;min-height:0;border:0;background:transparent;color:inherit;padding:0;font:inherit;line-height:inherit;letter-spacing:inherit;text-align:left;text-transform:none;white-space:normal;overflow-wrap:break-word;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;cursor:pointer}.recommendation small{font-size:8px;text-transform:uppercase;letter-spacing:.1em;color:#77736c}.recommendation strong{font-size:11px}.recommendation-copy>p{font-size:10px;color:#68655f;margin:7px 0 0}.recommendation-actions button{grid-column:auto;min-height:34px;text-transform:uppercase;font:600 9px inherit;letter-spacing:.08em;cursor:pointer}.recommendation .view{background:#fff;border:1px solid #171715}.recommendation .add{background:#171715;color:#fff;border:1px solid #171715}.typing{display:flex;align-items:center;gap:4px;margin:16px 0 10px 33px}.typing span{width:6px;height:6px;border-radius:50%;background:#777;animation:pulse 1.1s infinite}.typing span:nth-child(2){animation-delay:.15s}.typing span:nth-child(3){animation-delay:.3s}.typing em{font:normal 9px inherit;color:#777;margin-left:5px}.typing[hidden]{display:none}@keyframes pulse{0%,60%,100%{opacity:.3;transform:translateY(0)}30%{opacity:1;transform:translateY(-3px)}}.composer{margin:0 14px 10px;border:1px solid #c9c4bb;background:#fff;display:grid;grid-template-columns:minmax(0,1fr) 41px;align-items:end}.composer textarea{width:100%;resize:none;border:0;outline:0;min-height:51px;max-height:90px;padding:16px 12px;background:transparent;font:13px inherit}.composer button{width:34px;height:34px;margin:0 6px 8px 0;border:0;border-radius:50%;background:var(--pt-accent);color:#fff;font-size:19px;cursor:pointer}.panel>footer{text-align:center;padding:0 10px 10px;color:#969188;text-transform:uppercase;font-size:8px;letter-spacing:.13em}.panel>footer span{color:#171715;font-size:11px}@media(max-width:560px){:host{right:12px;bottom:12px}.launcher{width:58px;height:58px;min-height:58px;padding:10px;border-radius:50%}.launcher span:nth-child(2),.launcher i{display:none}.launcher-mark{border:0}.panel{position:fixed!important;inset:max(8px,env(safe-area-inset-top)) 8px max(8px,env(safe-area-inset-bottom))!important;width:calc(100vw - 16px)!important;min-width:0!important;max-width:calc(100vw - 16px)!important;height:calc(100dvh - 16px)!important;max-height:calc(100dvh - 16px)!important;border:1px solid #d7d2c9}.conversation{padding-left:14px;padding-right:14px}.composer textarea,.variants select{font-size:16px}}@media(max-height:620px){.panel header{min-height:60px;padding-top:9px;padding-bottom:9px}.conversation{padding-top:10px}.welcome-mark{display:none}.welcome h2{font-size:23px}.welcome{padding-top:0;padding-bottom:12px}.quick.initial{padding-bottom:8px}.composer{margin-bottom:7px}.panel>footer{padding-bottom:7px}}:host{--pt-chat-background:#f7f5f0;--pt-chat-surface:#fff;--pt-chat-border:#d7d2c9;--pt-chat-muted:#68655f;--pt-chat-radius:0px}.panel{background:var(--pt-chat-background);border-color:var(--pt-chat-border);border-radius:var(--pt-chat-radius)}.message.assistant>div>p,.recommendation,.quick button,.composer{background:var(--pt-chat-surface)}.message.assistant>div>p,.recommendation,.quick button,.composer{border-color:var(--pt-chat-border)}.recommendation-copy>p,.welcome p{color:var(--pt-chat-muted)}.recommendation .add{background:var(--pt-chat-text,#171715);border-color:var(--pt-chat-text,#171715);color:var(--pt-chat-surface,#fff)}@media(prefers-reduced-motion:reduce){.typing span{animation:none}}`;
    }
  }

  customElements.define(TAG, PromptRailsShopAssistant);
})();
