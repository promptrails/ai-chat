// Presentation-only TR/EN copy. Keep merchant/custom labels, product names,
// identifiers, URLs, and variant values out of translation.
const trWords = new Set(
  "bir bu ve için ile olan stokta ürün ürünler renk beden benzer nasıl var yok istiyorum göster öner ceket ürünleri aşağıda arasından hangi mi mı değil kontrol edebilirsin sipariş durum iade teslimat kargo yurt dışı ederiz evet".split(
    " ",
  ),
);
const enWords = new Set(
  "a the and for with are in you your is here can i show find would like looking please which these available product products stock color size under similar jacket check below what my where order status yes we ship shipping internationally international delivery return returns".split(
    " ",
  ),
);

export function storefrontLanguage(text, fallback) {
  const words =
    String(text ?? "")
      .toLocaleLowerCase("tr-TR")
      .match(/\p{L}+/gu) ?? [];
  let tr = 0;
  let en = 0;
  for (const word of new Set(words)) {
    if (trWords.has(word)) tr += 1;
    if (enWords.has(word.replaceAll("ı", "i"))) en += 1;
  }
  if (tr > en && tr >= 2) return "tr-TR";
  if (en > tr && en >= 2) return "en-US";
  return fallback;
}

const categoryPairs = [
  ["Dış Giyim", "Outerwear"],
  ["Kaban", "Coat", "Coats"],
  ["Mont", "Jacket", "Jackets"],
  ["Ceket", "Jacket"],
  ["Blazer & Ceket", "Blazers & Jackets", "Blazer & Jacket", "Blazer & Ceket"],
  ["Blazer Ceket", "Blazer", "Blazers"],
  ["Trençkot", "Trench Coat", "Trench Coats"],
  ["Çanta", "Bag", "Bags"],
  ["Telefon Çantası", "Phone Bag", "Phone Bags"],
  ["Omuz Çantası", "Shoulder Bag", "Shoulder Bags"],
  ["El Çantası", "Handbag", "Handbags"],
  ["Takı", "Jewelry", "Jewellery"],
  ["Aksesuar", "Accessory", "Accessories"],
  ["Atkı", "Scarf", "Scarves"],
  ["Gömlek", "Shirt", "Shirts"],
  ["Tişört", "T-shirt", "T-shirts", "Tee"],
  ["Pantolon", "Trousers", "Pants"],
  ["Etek", "Skirt", "Skirts"],
  ["Elbise", "Dress", "Dresses"],
  ["Hırka", "Cardigan", "Cardigans"],
  ["Kazak", "Sweater", "Sweaters"],
  ["Triko", "Knitwear"],
  ["Triko & Kazak", "Knitwear & Sweaters", "Triko&Kazak"],
  ["Yelek", "Vest", "Vests"],
  ["Bluz", "Blouse", "Blouses"],
  ["Body", "Bodysuit", "Bodysuits"],
  ["Bluz & Body", "Blouses & Bodysuits", "Bluz&Body"],
  ["Deri Ceket", "Leather Jacket", "Leather Jackets"],
  ["Polar", "Fleece"],
];
const foldCategory = (value) =>
  String(value ?? "")
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replaceAll("ı", "i")
    .replace(/\s*&\s*/g, " & ");
const categoryLabels = new Map(
  categoryPairs.flatMap(([tr, en, ...aliases]) => [
    [foldCategory(tr), { tr, en }],
    [foldCategory(en), { tr, en }],
    ...aliases.map((alias) => [foldCategory(alias), { tr, en }]),
  ]),
);

export function storefrontCategory(value, locale) {
  // An unrecognized merchant category is optional; omit it instead of
  // inventing a translation or mixing languages in the card.
  return categoryLabels.get(foldCategory(value))?.[locale?.startsWith("tr") ? "tr" : "en"] ?? "";
}

export function hasMultiBuyCondition(label) {
  return /(?:\b(?:multi[- ]buy|second item|multiple items)\b|\b(?:buy|buying) \d+ or more\b|(?:^|\s)\d{1,2} ve üzeri(?:\s+(?:ürün|alışveriş|sepette|%))|(?:^|\s)\d+\.\s*ürün)/iu.test(
    label,
  );
}

export function storefrontOfferLabel(label, locale) {
  if (!locale?.startsWith("en")) return label;
  // Translate only complete, unambiguous stock phrases; merchant titles or
  // compounded terms stay verbatim rather than changing an offer's meaning.
  const copy = label.trim().toLocaleLowerCase("tr-TR");
  if (copy === "sepette") return "In cart";
  const threshold = copy.match(/^(\d+) ve üzeri sepette$/);
  if (threshold) return `In cart when buying ${threshold[1]} or more`;
  const secondItem = copy.match(/^2\.\s*ürüne\s+%(\d+(?:[.,]\d+)?)\s+indirim$/);
  if (secondItem) return `${secondItem[1].replace(",", ".")}% off the second item`;
  const multi = copy.match(/^(\d+) ve üzeri(?: alışverişlerde)?\s+%(\d+(?:[.,]\d+)?)\s+indirim$/);
  if (multi) return `${multi[2].replace(",", ".")}% off when buying ${multi[1]} or more`;
  const cart = copy.match(/^sepette\s+%(\d+(?:[.,]\d+)?)\s+indirim$/);
  if (cart) return `${cart[1].replace(",", ".")}% off in cart`;
  return label;
}
