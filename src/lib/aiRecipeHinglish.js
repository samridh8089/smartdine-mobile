/**
 * Bilingual English/Hinglish AI Recipe Helper & Canonical Inventory Alias Matcher (Mobile APK)
 *
 * Mirrors `src/lib/aiRecipeHinglish.ts` for offline fallback, deduplication, and alias matching.
 */

const TOKEN_CANONICAL_MAP = {
  onion: 'onion',
  onions: 'onion',
  pyaaz: 'onion',
  pyaz: 'onion',
  kanda: 'onion',
  tomato: 'tomato',
  tomatoes: 'tomato',
  tamatar: 'tomato',
  ginger: 'ginger',
  adrak: 'ginger',
  garlic: 'garlic',
  lahsun: 'garlic',
  lehsun: 'garlic',
  lasun: 'garlic',
  coriander: 'coriander',
  cilantro: 'coriander',
  dhaniya: 'coriander',
  dhania: 'coriander',
  turmeric: 'turmeric',
  haldi: 'turmeric',
  chilli: 'chilli',
  chillies: 'chilli',
  chili: 'chilli',
  chilies: 'chilli',
  mirch: 'chilli',
  mirchi: 'chilli',
  cumin: 'cumin',
  jeera: 'cumin',
  zeera: 'cumin',
  cardamom: 'cardamom',
  elaichi: 'cardamom',
  clove: 'clove',
  cloves: 'clove',
  laung: 'clove',
  lavang: 'clove',
  cinnamon: 'cinnamon',
  dalchini: 'cinnamon',
  mint: 'mint',
  pudina: 'mint',
  fenugreek: 'fenugreek',
  methi: 'methi',
  kasoori: 'kasuri',
  pepper: 'pepper',
  blackpepper: 'black pepper',
  asafoetida: 'hing',
  ajwain: 'carom',
  red: 'red',
  lal: 'red',
  laal: 'red',
  green: 'green',
  hara: 'green',
  hari: 'green',
  hare: 'green',
  black: 'black',
  kali: 'black',
  kala: 'black',
  kaali: 'black',
  white: 'white',
  safed: 'white',
  curd: 'curd',
  yogurt: 'curd',
  yoghurt: 'curd',
  dahi: 'curd',
  milk: 'milk',
  doodh: 'milk',
  dudh: 'milk',
  butter: 'butter',
  makhan: 'butter',
  makkhan: 'butter',
  cream: 'cream',
  malai: 'cream',
  paneer: 'paneer',
  cheese: 'cheese',
  ghee: 'ghee',
  oil: 'oil',
  tel: 'oil',
  sugar: 'sugar',
  cheeni: 'sugar',
  chini: 'sugar',
  shakkar: 'sugar',
  jaggery: 'jaggery',
  gur: 'jaggery',
  gud: 'jaggery',
  salt: 'salt',
  namak: 'salt',
  water: 'water',
  pani: 'water',
  paani: 'water',
  rice: 'rice',
  chawal: 'rice',
  chaval: 'rice',
  atta: 'wheat flour',
  maida: 'refined flour',
  besan: 'gram flour',
  sooji: 'semolina',
  rava: 'semolina',
  cashew: 'cashew',
  cashews: 'cashew',
  kaju: 'cashew',
  almond: 'almond',
  almonds: 'almond',
  badam: 'almond',
  pistachio: 'pistachio',
  pistachios: 'pistachio',
  pista: 'pistachio',
  raisin: 'raisin',
  raisins: 'raisin',
  kishmish: 'raisin',
  saffron: 'saffron',
  kesar: 'saffron',
  potato: 'potato',
  potatoes: 'potato',
  aloo: 'potato',
  alu: 'potato',
  pea: 'peas',
  peas: 'peas',
  matar: 'peas',
  mutter: 'peas',
  spinach: 'spinach',
  palak: 'spinach',
  lemon: 'lemon',
  lemons: 'lemon',
  nimbu: 'lemon',
  neebu: 'lemon',
  cauliflower: 'cauliflower',
  gobhi: 'cauliflower',
  gobi: 'cauliflower',
  carrot: 'carrot',
  carrots: 'carrot',
  gajar: 'carrot',
  capsicum: 'capsicum',
  shimla: 'capsicum',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  anday: 'egg',
  chicken: 'chicken',
  murgh: 'chicken',
  murg: 'chicken',
  chickpea: 'chickpea',
  chickpeas: 'chickpea',
  chana: 'chickpea',
  chole: 'chickpea',
  chhole: 'chickpea',
  lentil: 'dal',
  lentils: 'dal',
  paste: 'paste',
  past: 'paste',
  pste: 'paste',
  powder: 'powder',
  powdr: 'powder',
  puree: 'puree',
  pury: 'puree',
  sauce: 'sauce',
  ketchup: 'ketchup',
  masala: 'masala',
  masla: 'masala',
  seeds: 'seed',
  seed: 'seed',
  cloves: 'clove',
  buns: 'bun',
  cubes: 'cube',
  strands: 'strand'
};

const STRIP_FILLER_TOKENS = new Set([
  'fresh',
  'pure',
  'organic',
  'natural',
  'raw',
  'fine',
  'finely',
  'chopped',
  'minced',
  'grated',
  'sliced',
  'crushed',
  'ground',
  'amul',
  'mother',
  'dairy',
  'filtered',
  'deseeded',
  'peeled',
  'heavy',
  'cooking',
  'hung',
  'greek',
  'thick',
  'diced',
  'leaf',
  'leaves',
  'nut',
  'nuts',
  'loose',
  'bulk',
  'local',
  'branded',
  'for',
  'garnish',
  'to',
  'taste'
]);

// Tuple: [pattern, bilingualLabelWhenNoParens, shortHinglishWhenParensExist]
const HINGLISH_INGREDIENT_ALIASES = [
  [/\bcoriander leaves(?=$|[^a-z0-9])/gi, 'Hara Dhaniya (Coriander Leaves)', 'Hara Dhaniya'],
  [/\bfresh coriander(?=$|[^a-z0-9])/gi, 'Hara Dhaniya (Coriander)', 'Hara Dhaniya'],
  [/\bcoriander powder(?=$|[^a-z0-9])/gi, 'Dhaniya Powder', 'Dhaniya Powder'],
  [/\bcoriander(?=$|[^a-z0-9])/gi, 'Hara Dhaniya', 'Hara Dhaniya'],
  [/\bfresh mint chutney(?=$|[^a-z0-9])/gi, 'Fresh Pudina Chutney (Mint)', 'Fresh Pudina Chutney'],
  [/\bmint green chutney(?=$|[^a-z0-9])/gi, 'Hari Pudina Chutney (Mint)', 'Hari Pudina Chutney'],
  [/\bmint chutney(?=$|[^a-z0-9])/gi, 'Pudina Chutney (Mint)', 'Pudina Chutney'],
  [/\bmint leaves(?=$|[^a-z0-9])/gi, 'Pudina Leaves (Mint)', 'Pudina Leaves'],
  [/\bfresh mint(?=$|[^a-z0-9])/gi, 'Fresh Pudina (Mint)', 'Fresh Pudina'],
  [/\bturmeric powder(?=$|[^a-z0-9])/gi, 'Haldi Powder (Turmeric)', 'Haldi Powder'],
  [/\bturmeric(?=$|[^a-z0-9])/gi, 'Haldi (Turmeric)', 'Haldi'],
  [/\bkashmiri red chill?i powder(?=$|[^a-z0-9])/gi, 'Kashmiri Lal Mirch Powder'],
  [/\bred chill?i powder(?=$|[^a-z0-9])/gi, 'Lal Mirch Powder'],
  [/\bgreen chill(?:y|ies)(?=$|[^a-z0-9])/gi, 'Hari Mirch (Green Chilli)', 'Hari Mirch'],
  [/\bcumin seeds?(?=$|[^a-z0-9])/gi, 'Jeera (Cumin Seeds)', 'Jeera'],
  [/\bginger[- ]garlic paste(?=$|[^a-z0-9])/gi, 'Adrak Lahsun Paste'],
  [/\bgarlic[- ]ginger paste(?=$|[^a-z0-9])/gi, 'Adrak Lahsun Paste'],
  [/\btomato[- ]onion gravy(?=$|[^a-z0-9])/gi, 'Tamatar Pyaaz Gravy'],
  [/\bonion[- ]tomato gravy(?=$|[^a-z0-9])/gi, 'Pyaaz Tamatar Gravy'],
  [/\bfresh tomato puree(?=$|[^a-z0-9])/gi, 'Fresh Tamatar Puree (Tomato)', 'Fresh Tamatar Puree'],
  [/\btomato puree(?=$|[^a-z0-9])/gi, 'Tamatar Puree (Tomato)', 'Tamatar Puree'],
  [/\bfried onions?(?:\s*\(birista\))?(?=$|[^a-z0-9])/gi, 'Fried Pyaaz (Birista)', 'Fried Pyaaz'],
  [/\bonions?(?=$|[^a-z0-9])/gi, 'Pyaaz (Onion)', 'Pyaaz'],
  [/\btomatoes?(?=$|[^a-z0-9])/gi, 'Tamatar (Tomato)', 'Tamatar'],
  [/\bfresh red carrots?(?=$|[^a-z0-9])/gi, 'Fresh Lal Gajar (Carrots)', 'Fresh Lal Gajar'],
  [/\bcarrots?(?=$|[^a-z0-9])/gi, 'Gajar (Carrot)', 'Gajar'],
  [/\bhung curd\s*\/\s*(?:greek )?yogurt(?=$|[^a-z0-9])/gi, 'Hung Dahi (Curd)', 'Hung Dahi'],
  [/\b(?:thick fresh )?curd\s*\/\s*yogurt(?=$|[^a-z0-9])/gi, 'Dahi (Curd)', 'Dahi'],
  [/\bhung curd(?=$|[^a-z0-9])/gi, 'Hung Dahi (Curd)', 'Hung Dahi'],
  [/\bcurd(?=$|[^a-z0-9])/gi, 'Dahi (Curd)', 'Dahi'],
  [/\b(?:greek )?yogurt(?=$|[^a-z0-9])/gi, 'Dahi (Yogurt)', 'Dahi'],
  [/\bhoney\s*\/\s*sugar(?=$|[^a-z0-9])/gi, 'Honey / Cheeni (Sugar)', 'Honey / Cheeni'],
  [/\brefined sugar(?=$|[^a-z0-9])/gi, 'Cheeni (Sugar)', 'Cheeni'],
  [/\bsugar(?=$|[^a-z0-9])/gi, 'Cheeni (Sugar)', 'Cheeni'],
  [/\bpotatoes?(?=$|[^a-z0-9])/gi, 'Aloo (Potato)', 'Aloo'],
  [/\bgreen peas(?=$|[^a-z0-9])/gi, 'Matar (Green Peas)', 'Matar'],
  [/\bspinach(?=$|[^a-z0-9])/gi, 'Palak (Spinach)', 'Palak'],
  [/\bfresh lemon(?=$|[^a-z0-9])/gi, 'Fresh Nimbu (Lemon)', 'Fresh Nimbu'],
  [/\blemon(?=$|[^a-z0-9])/gi, 'Nimbu (Lemon)', 'Nimbu']
];

const HINGLISH_STEP_NOUN_RULES = [
  [/\bginger[- ]garlic paste\b/gi, 'adrak-lahsun paste'],
  [/\bgarlic[- ]ginger paste\b/gi, 'adrak-lahsun paste'],
  [/\bkashmiri (?:red )?chil+i powder\b/gi, 'kashmiri lal mirch powder'],
  [/\bred chil+i powder\b/gi, 'lal mirch powder'],
  [/\bturmeric powder\b/gi, 'haldi powder'],
  [/\bturmeric\b/gi, 'haldi'],
  [/\bgreen cardamom powder\b/gi, 'elaichi powder'],
  [/\bcardamom powder\b/gi, 'elaichi powder'],
  [/\bsaffron strands\b|\bsaffron\b/gi, 'kesar'],
  [/\bcoriander leaves\b|\bfresh coriander\b|\bcoriander\b/gi, 'hara dhaniya'],
  [/\bmint leaves\b/gi, 'pudina leaves'],
  [/\bgreen chill(?:y|ies)\b/gi, 'hari mirch'],
  [/\btomato-cashew onion gravy\b/gi, 'tamatar-kaju pyaaz gravy'],
  [/\btomato onion gravy\b/gi, 'tamatar pyaaz gravy'],
  [/\btomato puree\b/gi, 'tamatar puree'],
  [/\bcashew nut paste\b|\bcashew paste\b/gi, 'kaju paste'],
  [/\bhung curd\b/gi, 'hung dahi'],
  [/\bcurd\s*\/\s*yogurt\b|\bcurd\b|\byogurt\b/gi, 'dahi'],
  [/\bonions?\b/gi, 'pyaaz'],
  [/\btomatoes?\b/gi, 'tamatar'],
  [/\bred carrots?\b/gi, 'lal gajar'],
  [/\bcarrots?\b/gi, 'gajar'],
  [/\bpotatoes?\b/gi, 'aloo'],
  [/\bgreen peas\b/gi, 'matar'],
  [/\bsugar\b/gi, 'cheeni']
];

const HINGLISH_PHRASE_RULES = [
  [/\bin a heavy[- ]bottom(?:ed)? (pan|handi|vessel|pot|kadhai|kadai),?\s*/gi, 'heavy-bottom $1 me '],
  [/\bin a heavy (pan|handi|vessel|pot|kadhai|kadai),?\s*/gi, 'heavy $1 me '],
  [/\bin a (?:hot |separate )?(tandoor\/pan|tandoor|pan|kadhai|kadai|bowl|glass|shaker|vessel|flat[- ]?tawa|tawa),?\s*/gi, '$1 me '],
  [/\bon medium-low flame\b/gi, 'medium-low flame par'],
  [/\bon medium flame\b/gi, 'medium flame par'],
  [/\bon low heat\b|\bon low flame\b/gi, 'low flame par'],
  [/\bon high heat\b|\bat high temperature\b/gi, 'high flame par'],
  [/\bfor at least (\d+) hours?\b/gi, 'kam se kam $1 ghante ke liye'],
  [/\bfor (\d+(?:-\d+)?) (?:minutes?|mins?)\b/gi, '$1 minute tak'],
  [/\bfor (\d+(?:-\d+)?) (?:seconds?|secs?)\b/gi, '$1 second tak'],
  [/\bstirring continuously\b/gi, 'lagatar chalate hue'],
  [/\bwhile mashing continuously\b/gi, 'lagatar mash karte hue'],
  [/\bbefore serving(?: warm or chilled| hot| warm)?\b/gi, 'serve karne se pahle'],
  [/\bbefore plating\b/gi, 'plate karne se pahle'],
  [/\buntil milk reduces and ([^.,;]+) soften\b/gi, 'jab tak milk reduce aur $1 soft na ho jaye'],
  [/\buntil oil separates\b/gi, 'jab tak oil separate na ho jaye'],
  [/\buntil ghee separates(?: on edges)?\b/gi, 'jab tak ghee edges se separate na ho jaye'],
  [/\buntil (?:80%|70%|fully) cooked\b/gi, 'achhe se cook hone tak'],
  [/\buntil golden brown and (aromatic|crisp)\b/gi, 'golden brown aur $1 hone tak'],
  [/\buntil golden brown\b|\buntil golden\b/gi, 'golden brown hone tak'],
  [/\buntil translucent\b/gi, 'translucent (naram) hone tak'],
  [/\buntil smooth(?:ly)?\b/gi, 'smooth hone tak'],
  [/\buntil tender and aromatic\b/gi, 'tender aur aromatic hone tak'],
  [/\buntil soft\b|\buntil tender\b/gi, 'soft hone tak'],
  [/\buntil fluffy\b/gi, 'fluffy hone tak']
];

const GENERIC_PAREN_QUALIFIERS = new Set([
  'loose', 'fresh', 'raw', 'whole', 'bulk', 'local', 'branded', 'regular',
  'small', 'medium', 'large', 'unsalted', 'salted', 'pack', 'packet', 'pkt',
  'piece', 'pieces', 'pcs', 'pc', 'box', 'bottle', 'bag', 'pouch', 'tin',
  'can', 'jar', 'crate', 'tray', 'carton', 'roll', 'kg', 'kgs', 'g', 'gm',
  'gms', 'gram', 'grams', 'l', 'ltr', 'litre', 'litres', 'liter', 'liters', 'ml',
]);

function extractStructuredVariants(rawName) {
  const full = (rawName || '').trim().toLowerCase();
  if (!full) return { full: '', withoutParen: '', parenAliases: [] };
  const withoutParen = full.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const parenAliases = [];
  for (const m of full.matchAll(/\(([^)]+)\)/g)) {
    const inner = String(m[1] || '').trim();
    if (!inner || /^\d/.test(inner) || GENERIC_PAREN_QUALIFIERS.has(inner)) continue;
    parenAliases.push(inner);
  }
  return { full, withoutParen, parenAliases };
}

function extractNameVariants(rawName) {
  const parsed = extractStructuredVariants(rawName);
  if (!parsed.full) return [];
  const variants = new Set([parsed.full]);
  if (parsed.withoutParen) variants.add(parsed.withoutParen);
  for (const alias of parsed.parenAliases) variants.add(alias);
  return Array.from(variants);
}

function preprocessCulinaryPhrase(text) {
  return text
    .toLowerCase()
    .replace(/[&+/\\_,.\-()]+/g, ' ')
    .replace(/\bte[zj]\s*patta\b/g, 'bayleaf')
    .replace(/\bshimla\s*mirch\b/g, 'capsicum')
    .replace(/\bbell\s*pepper\b/g, 'capsicum')
    .replace(/\bcottage\s*cheese\b/g, 'paneer')
    .replace(/\b(?:hara|fresh|green)\s*dhaniy?a\b|\bgreen\s*coriander\b/g, 'coriander')
    .replace(/\bgreen\s*cardamom\b/g, 'cardamom')
    .replace(/\bkas[uo]{1,2}ri\s*methi\b/g, 'kasurimethi')
    .replace(/\brefined\s*flour\b|\ball\s*purpose\s*flour\b/g, 'refinedflour')
    .replace(/\bwhole\s*wheat\s*flour\b|\bwheat\s*flour\b/g, 'wheatflour')
    .replace(/\bgram\s*flour\b/g, 'gramflour')
    .replace(/\bclarified\s*butter\b|\bdesi\s*ghee\b/g, 'ghee')
    .replace(/\s+/g, ' ')
    .trim();
}

function canonicalizeSingleVariant(variant) {
  const pre = preprocessCulinaryPhrase(variant);
  if (!pre) return [];
  const rawTokens = pre.split(' ').filter(Boolean);
  const mapped = [];
  for (const tok of rawTokens) {
    if (STRIP_FILLER_TOKENS.has(tok)) continue;
    const canon = TOKEN_CANONICAL_MAP[tok] || tok;
    for (const sub of canon.split(' ')) {
      if (sub && !STRIP_FILLER_TOKENS.has(sub) && !mapped.includes(sub)) mapped.push(sub);
    }
  }
  return mapped.sort();
}

export function canonicalizeIngredientKey(rawName) {
  const variants = extractNameVariants(rawName);
  if (variants.length === 0) return '';
  let bestTokens = [];
  for (const v of variants) {
    if (v.includes('(')) continue;
    const tokens = canonicalizeSingleVariant(v);
    if (tokens.length > 0) {
      bestTokens = tokens;
      break;
    }
  }
  if (bestTokens.length === 0) bestTokens = canonicalizeSingleVariant(variants[0]);
  return bestTokens.join('+');
}

function getAllCanonicalKeys(rawName) {
  const variants = extractNameVariants(rawName);
  const keys = new Set();
  for (const v of variants) {
    const tokens = canonicalizeSingleVariant(v);
    if (tokens.length > 0) keys.add(tokens.join('+'));
  }
  return Array.from(keys);
}

function levenshtein(a, b) {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 99;
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = i - 1;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[j], dp[j - 1]);
      prev = tmp;
    }
  }
  return dp[b.length];
}

function tokensFuzzyEqual(keyA, keyB) {
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;
  const tA = keyA.split('+');
  const tB = keyB.split('+');
  if (tA.length !== tB.length) return false;
  let diffs = 0;
  for (let i = 0; i < tA.length; i++) {
    if (tA[i] === tB[i]) continue;
    if (tA[i].length >= 4 && tB[i].length >= 4 && levenshtein(tA[i], tB[i]) === 1) diffs++;
    else return false;
  }
  return diffs <= 1;
}

export function findAliasMatchingInventoryItem(ingName, inventoryItems = []) {
  const ingParsed = extractStructuredVariants(ingName);
  if (!ingParsed.full) return null;

  const list = inventoryItems || [];
  for (const inv of list) {
    const invParsed = extractStructuredVariants(inv.name || '');
    if (invParsed.full && invParsed.full === ingParsed.full) return inv;
  }
  if (ingParsed.withoutParen) {
    for (const inv of list) {
      const invParsed = extractStructuredVariants(inv.name || '');
      if (invParsed.withoutParen && invParsed.withoutParen === ingParsed.withoutParen) return inv;
    }
  }

  const ingVariants = extractNameVariants(ingName);
  for (const inv of list) {
    const invVariants = extractNameVariants(inv.name || '');
    for (const iv of ingVariants) {
      for (const nv of invVariants) {
        if (iv === nv) return inv;
      }
    }
  }

  const ingKeys = getAllCanonicalKeys(ingName);
  for (const inv of list) {
    const invKeys = getAllCanonicalKeys(inv.name || '');
    for (const ik of ingKeys) {
      for (const nk of invKeys) {
        if (ik === nk) return inv;
      }
    }
  }

  for (const inv of list) {
    const invKeys = getAllCanonicalKeys(inv.name || '');
    for (const ik of ingKeys) {
      for (const nk of invKeys) {
        if (tokensFuzzyEqual(ik, nk)) return inv;
      }
    }
  }

  return null;
}

export function areIngredientNamesSame(nameA, nameB) {
  const keysA = getAllCanonicalKeys(nameA);
  const keysB = getAllCanonicalKeys(nameB);
  for (const a of keysA) {
    for (const b of keysB) {
      if (tokensFuzzyEqual(a, b)) return true;
    }
  }
  return false;
}

export function translateIngredientNameToHinglish(name) {
  let out = (name || '').trim();
  if (!out) return out;

  // Normalize bilingual paren names cleanly so no double parentheses like "(Elaichi) (Elaichi)" happen
  out = out
    .replace(/green cardamom powder(?:\s*\(elaichi\))?(?=$|[^a-z0-9])/gi, 'Elaichi Powder (Cardamom)')
    .replace(/cardamom powder(?:\s*\(elaichi\))?(?=$|[^a-z0-9])/gi, 'Elaichi Powder (Cardamom)')
    .replace(/saffron strands(?:\s*\(kesar\))?(?=$|[^a-z0-9])/gi, 'Kesar Strands (Saffron)')
    .replace(/refined flour\s*\(maida\)(?=$|[^a-z0-9])/gi, 'Maida (Refined Flour)')
    .replace(/whole wheat flour\s*\(atta\)(?=$|[^a-z0-9])/gi, 'Gehu Atta (Whole Wheat Flour)')
    .replace(/roasted gram flour\s*\(besan\)(?=$|[^a-z0-9])/gi, 'Bhuna Besan (Roasted Gram Flour)');

  const hasQualifierParen = /\([^)]+\)/.test(out);
  const protectedParens = [];
  const stashParens = text =>
    text.replace(/\([^)]*\)/g, m => {
      const idx = protectedParens.push(m) - 1;
      return `__PAREN_${idx}__`;
    });

  out = stashParens(out);

  for (const [pattern, bilingualLabel, shortHinglish] of HINGLISH_INGREDIENT_ALIASES) {
    pattern.lastIndex = 0;
    if (pattern.test(out)) {
      pattern.lastIndex = 0;
      const chosen = hasQualifierParen && shortHinglish ? shortHinglish : bilingualLabel;
      out = out.replace(pattern, () => stashParens(chosen));
    }
  }

  return out
    .replace(/__PAREN_(\d+)__/g, (_, idx) => protectedParens[Number(idx)] ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

function capitalizeSentence(text) {
  const trimmed = text.trim();
  if (!trimmed) return '';
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}

function translateSingleClauseToHinglish(rawClause) {
  let clause = rawClause.trim().replace(/\.$/, '').trim();
  if (!clause) return '';

  for (const [pattern, replacement] of HINGLISH_STEP_NOUN_RULES) {
    clause = clause.replace(pattern, replacement);
  }
  for (const [pattern, replacement] of HINGLISH_PHRASE_RULES) {
    clause = clause.replace(pattern, replacement);
  }

  const locRegex = /^((?:heavy-bottom |heavy |separate |hot )?\S+)\s+me(?:,\s*|\s+)(.*)$/i;
  let locPrefix = '';
  const locMatch = clause.match(locRegex);
  if (locMatch) {
    locPrefix = locMatch[1].trim() + ' me ';
    clause = locMatch[2].trim();
  }

  const clausePatterns = [
    [/^prep and wash (?:fresh )?(.+?)\s+for\s+(.+)$/i, (_, what, dish) => `${dish} ke liye ${what} ko wash aur prep karein`],
    [/^prep and wash (.+)$/i, (_, what) => `${what} ko wash aur prep karein`],
    [/^wash,\s*peel,?\s*and (?:finely )?grate (.+)$/i, (_, what) => `${what} ko wash, peel aur grate karein`],
    [/^grate (.+?)\s+finely$/i, (_, what) => `${what} ko finely grate karein`],
    [/^grate (.+)$/i, (_, what) => `${what} grate karein`],
    [/^wash and pressure cook (.+?)\s+with\s+(.+?)\s+(soft hone tak|jab tak.*)$/i, (_, what, withWhat, cond) => `${what} ko ${withWhat} ke saath ${cond} pressure cook karein`],
    [/^wash and pressure cook (.+?)\s+with\s+(.+)$/i, (_, what, withWhat) => `${what} ko ${withWhat} ke saath wash karke pressure cook karein`],
    [/^cut (.+?)\s+into\s+(.+)$/i, (_, what, shape) => `${what} ko ${shape} me cut karein`],
    [/^marinate (.+?)\s+in\s+(.+?)\s+(\d+(?:-\d+)?\s+(?:minute|ghante)\s+(?:tak|ke liye))$/i, (_, what, inWhat, dur) => `${what} ko ${inWhat} me ${dur} marinate karein`],
    [/^marinate (.+?)\s+(?:in|with)\s+(.+)$/i, (_, what, inWhat) => `${what} ko ${inWhat} me marinate karein`],
    [/^(?:char-grill|grill|sear)(?: or sear)? (.+?)\s+(\S+\s+me)\s+(.+)$/i, (_, what, pan, rest) => `${pan} ${what} ko ${rest} grill ya sear karein`],
    [/^(?:char-grill|grill|sear)(?: or sear)? (.+)$/i, (_, what) => `${what} ko grill/sear karein`],
    [/^cook (.+?)\s+in\s+(.+?)\s+and\s+boil\s+(.+)$/i, (_, what, liquid, rest) => `${what} ko ${liquid} me cook karein aur ${rest} boil karein`],
    [/^heat (.+?)\s+(\S+\s+me)\s*saut[eé]\s+(.+)$/i, (_, fat, pan, what) => `${pan} ${fat} heat karein aur ${what} sauté karein`],
    [/^heat (.+?)\s+in\s+(?:a\s+)?(\S+),\s*saut[eé]\s+(.+)$/i, (_, fat, pan, what) => `${pan} me ${fat} heat karein aur ${what} sauté karein`],
    [/^heat ([^,]+),\s*saut[eé]\s+(.+)$/i, (_, fat, what) => `${fat} heat karein aur ${what} sauté karein`],
    [/^heat ([^,]+),\s*add\s+(.+)$/i, (_, fat, what) => `${fat} heat karein aur ${what} add karein`],
    [/^heat (.+?)\s+and\s+saut[eé]\s+(.+)$/i, (_, fat, what) => `${fat} heat karein aur ${what} sauté karein`],
    [/^heat (.+)$/i, (_, what) => `${what} heat karein`],
    [/^melt ([^,]+?)\s+and\s+saut[eé]\s+(.+)$/i, (_, fat, what) => `${fat} melt karein aur ${what} sauté karein`],
    [/^melt ([^,]+?)\s+and\s+simmer\s+(.+)$/i, (_, fat, what) => `${fat} melt karein aur ${what} simmer karein`],
    [/^melt (.+)$/i, (_, what) => `${what} melt karein`],
    [/^pour in (.+?)\s+and\s+simmer(.*)$/i, (_, what, rest) => `${what} daalein aur${rest} simmer karein`],
    [/^pour in (.+)$/i, (_, what) => `${what} daalein`],
    [/^fold in ([^,]+),\s*simmer\s+(.+?)\s+and\s+finish\s+with\s+(.+)$/i, (_, what, sim, fin) => `${what} ko gently mix karein, ${sim} simmer karein aur ${fin} ke saath finish karein`],
    [/^fold in (.+)$/i, (_, what) => `${what} ko gently mix karein`],
    [/^stir in (.+)$/i, (_, what) => `${what} add karke mix karein`],
    [/^add (.+)$/i, (_, what) => `${what} add karein`],
    [/^cook (.+?)\s+thoroughly\s+(.+)$/i, (_, what, rest) => `${what} ko achhe se ${rest} cook karein`],
    [/^cook (.+?)\s+thoroughly$/i, (_, what) => `${what} ko achhe se cook karein`],
    [/^cook (.+)$/i, (_, what) => `${what} cook karein`],
    [/^simmer (.+)$/i, (_, what) => `${what} simmer karein`],
    [/^whisk (.+)$/i, (_, what) => `${what} achhe se whisk karein`],
    [/^knead (.+)$/i, (_, what) => `${what} knead karein`],
    [/^finish with (.+)$/i, (_, what) => `${what} ke saath finish karein`],
    [/^garnish with (.+)$/i, (_, what) => `${what} se garnish karein`],
    [/^serve (.+)$/i, (_, what) => `${what} serve karein`]
  ];

  let out = clause;
  for (const [pattern, formatter] of clausePatterns) {
    const match = out.match(pattern);
    if (match) {
      out = formatter(...match);
      break;
    }
  }

  out = `${locPrefix}${out}`
    .replace(/,\s+and\b/gi, ' aur')
    .replace(/\band\b/gi, 'aur')
    .replace(/\bwith\b/gi, 'ke saath')
    .replace(/\binto\b/gi, 'me')
    .replace(/\s+/g, ' ')
    .trim();

  return capitalizeSentence(out);
}

export function translateStepsToHinglish(steps) {
  const lines = String(steps || '')
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean);
  return lines
    .map(line => {
      const numMatch = line.match(/^(\d+[.)]\s*)(.*)$/);
      const prefix = numMatch ? numMatch[1] : '';
      const body = numMatch ? numMatch[2] : line;
      const clauses = body
        .split(/\s*;\s*/)
        .map(translateSingleClauseToHinglish)
        .filter(Boolean);
      const joined = clauses.join('; ');
      return `${prefix}${joined}${joined.endsWith('.') ? '' : '.'}`;
    })
    .join('\n');
}

export function localizeFallbackRecipeToHinglish(recipe) {
  return {
    ...recipe,
    preparationSteps: translateStepsToHinglish(recipe.preparationSteps || ''),
    ingredients: (recipe.ingredients || []).map(ing => ({
      ...ing,
      name: translateIngredientNameToHinglish(ing.name)
    }))
  };
}
