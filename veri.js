// Veri toplayıcı: TradingView tarayıcı (hızlı tarama), Yahoo ve Binance (mum verisi)
'use strict';
const { EKSTRA, sembolBilgisi, KRIPTO_HAVUZ } = require('./semboller');

const UA = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36',
  'Accept': '*/*',
  'Accept-Language': 'tr,en-US;q=0.9,en;q=0.8',
  'Origin': 'https://www.tradingview.com',
  'Referer': 'https://www.tradingview.com/'
};
const onbellek = new Map();

async function onbellekli(anahtar, sureMs, fn) {
  const k = onbellek.get(anahtar);
  const simdi = Date.now();

  // 1. Önbellek taze ise doğrudan dön
  if (k && (simdi - k.t < sureMs)) return k.v;

  // 2. Zaten devam eden bir sorgu varsa mükerrer istek atma
  if (k && k.bekleyen) return k.bekleyen;

  // 3. Son 15 saniyede rate-limit (429) yediysek ve elimizde eski veri varsa, TradingView'e yüklenmeyip eski veriyi dön
  if (k && k.v && k.hataZamani && (simdi - k.hataZamani < 15_000)) {
    return k.v;
  }

  const bekleyen = fn()
    .then(v => {
      onbellek.set(anahtar, { t: Date.now(), v, hataZamani: 0, bekleyen: null });
      return v;
    })
    .catch(e => {
      // 4. Hata durumunda (özellikle 429 Too Many Requests):
      // Elimizde eski veri varsa asla hata fırlatma, kullanıcıyı kesintisiz besle!
      if (k && k.v) {
        console.warn(`[KORUMA] ${anahtar} için API uyarısı (${e.message}). Önbellekteki veri korunarak sunuluyor.`);
        onbellek.set(anahtar, { ...k, t: Date.now(), hataZamani: Date.now(), bekleyen: null });
        return k.v;
      }
      onbellek.delete(anahtar);
      throw e;
    });

  onbellek.set(anahtar, { ...(k || {}), bekleyen });
  return bekleyen;
}

async function getJson(url, opts = {}) {
  const maxDeneme = 2;
  for (let deneme = 1; deneme <= maxDeneme; deneme++) {
    const ctrl = new AbortController();
    const zam = setTimeout(() => ctrl.abort(), 12000);
    try {
      const r = await fetch(url, { ...opts, headers: { ...UA, ...(opts.headers || {}) }, signal: ctrl.signal });
      if (r.status === 429) {
        if (deneme < maxDeneme) {
          // 429 durumunda 1 saniye bekle ve bir kez daha dene
          await new Promise(res => setTimeout(res, 1200));
          continue;
        }
        throw new Error(`HTTP 429 (Yoğun İstek) – ${url.split('?')[0]}`);
      }
      if (!r.ok) throw new Error(`HTTP ${r.status} – ${url.split('?')[0]}`);
      return await r.json();
    } finally {
      clearTimeout(zam);
    }
  }
}

// ---------------- TradingView tarayıcı ----------------
function hacimBaskiHesapla(o, h, l, c) {
  if (h != null && l != null && c != null && h > l) {
    const oran = Math.min(0.95, Math.max(0.05, (c - l) / (h - l)));
    const alisYuzde = Math.round(oran * 100);
    return { alisYuzde, satisYuzde: 100 - alisYuzde, gercek: false };
  }
  if (o != null && c != null) {
    const alisYuzde = c > o ? 60 : c < o ? 40 : 50;
    return { alisYuzde, satisYuzde: 100 - alisYuzde, gercek: false };
  }
  return null;
}

const TARAMA_KOLONLARI = [
  'name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc',
  'Recommend.All|15', 'Recommend.All|60', 'Recommend.All|120', 'Recommend.All|240', 'Recommend.All',
  'RSI|60', 'RSI|120', 'RSI|240', 'RSI', 'High.1M', 'Low.1M', 'ATR', 'EMA50', 'EMA200', 'market_cap_basic',
  'open', 'high', 'low'
];

function satirCoz(item) {
  const d = {};
  TARAMA_KOLONLARI.forEach((k, i) => { d[k] = item.d[i]; });
  return {
    id: item.s,
    kod: d.name,
    ad: d.description,
    fiyat: d.close,
    degisim: d.change,
    hacim: d.volume,
    goreceliHacim: d.relative_volume_10d_calc,
    tv: { s15: d['Recommend.All|15'], s1: d['Recommend.All|60'], s2: d['Recommend.All|120'], s4: d['Recommend.All|240'], g1: d['Recommend.All'] },
    rsi: { s1: d['RSI|60'], s2: d['RSI|120'], s4: d['RSI|240'], g1: d.RSI },
    ayYuksek: d['High.1M'], ayDusuk: d['Low.1M'],
    atr: d.ATR, ema50: d.EMA50, ema200: d.EMA200,
    piyasaDegeri: d.market_cap_basic,
    hacimAkisi: hacimBaskiHesapla(d.open, d.high, d.low, d.close),
  };
}

// ---------------- Resmi Açık API Yedekleri (Render/Bulut IP'lerinde TradingView 403 Koruması) ----------------
const YAHOO_MAP = {
  'BIST:XU100': 'XU100.IS', 'FX:USDTRY': 'TRY=X', 'FX:EURTRY': 'EURTRY=X', 'FX:GBPTRY': 'GBPTRY=X',
  'FX:EURUSD': 'EURUSD=X', 'TVC:GOLD': 'GC=F', 'OANDA:XAUUSD': 'GC=F', 'TVC:SILVER': 'SI=F',
  'OANDA:XAGUSD': 'SI=F', 'TVC:USOIL': 'CL=F', 'TVC:UKOIL': 'BZ=F', 'TVC:DXY': 'DX-Y.NYB',
  'TVC:SPX': '^GSPC', 'NASDAQ:NDX': '^NDX'
};
const BIST_YEDEK_KODLAR = [
  'THYAO', 'GARAN', 'AKBNK', 'ISCTR', 'YKBNK', 'KCHOL', 'SAHOL', 'TUPRS', 'EREGL', 'BIMAS',
  'ASELS', 'SISE', 'FROTO', 'TOASO', 'TCELL', 'TTKOM', 'PETKM', 'PGSUS', 'SASA', 'MGROS',
  'ENKAI', 'ARCLK', 'ASTOR', 'KRDMD', 'KOZAL', 'GUBRF', 'EKGYO', 'ODAS', 'DOHOL', 'TAVHL'
];
const KRIPTO_HARIC_RE = /^(USDC|USD1|XUSD|U|FDUSD|TUSD|EUR|USDP|RLUSD|DAI|AEUR|BFUSD|USDE|WBETH|BNSOL|PAXG|XAUT|RWUSD|NVDAB|TSLAB|SOXSB|SOXLB|SNDKB|ORCLB|MSTRB|AMZNB|AAPLB|GOOGB|COINB|QQQB|AVGOB|SPCXB|METAB|MSFTB|TSMB|NFLXB|AMDB|INTCB|PLTRB|HOOD|CRCLB)USDT$/;

function tvToYahoo(id) {
  if (!id) return null;
  if (YAHOO_MAP[id]) return YAHOO_MAP[id];
  const b = sembolBilgisi(id);
  if (b && b.yahoo) return b.yahoo;
  if (id.startsWith('BIST:')) return id.split(':')[1] + '.IS';
  if (id.startsWith('FX:')) return id.split(':')[1] + '=X';
  return null;
}

async function yahooTekSatir(id) {
  const yKod = tvToYahoo(id);
  if (!yKod) return null;
  try {
    const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(yKod)}?interval=1d&range=5d`);
    const r = j?.chart?.result?.[0];
    const meta = r?.meta;
    if (!meta || meta.regularMarketPrice == null) return null;
    const fiyat = +meta.regularMarketPrice;
    const prev = +(meta.chartPreviousClose || meta.previousClose || fiyat);
    const degisim = prev > 0 ? +(((fiyat - prev) / prev) * 100).toFixed(2) : 0;
    const q = r?.indicators?.quote?.[0] || {};
    const sonI = (q.close || []).length - 1;
    const o = sonI >= 0 && q.open?.[sonI] != null ? +q.open[sonI] : prev;
    const h = sonI >= 0 && q.high?.[sonI] != null ? +q.high[sonI] : Math.max(fiyat, prev);
    const l = sonI >= 0 && q.low?.[sonI] != null ? +q.low[sonI] : Math.min(fiyat, prev);
    const v = sonI >= 0 && q.volume?.[sonI] != null ? +q.volume[sonI] : 0;
    const kod = id.includes(':') ? id.split(':')[1] : id;
    const b = sembolBilgisi(id);
    const yonTahmin = degisim >= 1.5 ? 0.35 : (degisim <= -1.5 ? -0.35 : (degisim > 0.2 ? 0.15 : (degisim < -0.2 ? -0.15 : 0)));
    return {
      id, kod, ad: b?.ad || meta.shortName || kod, fiyat, degisim, hacim: v, goreceliHacim: 1.0,
      tv: { s15: yonTahmin, s1: yonTahmin, s2: yonTahmin, s4: yonTahmin, g1: yonTahmin },
      rsi: { s1: 50, s2: 50, s4: 50, g1: 50 },
      ayYuksek: meta.fiftyTwoWeekHigh || h, ayDusuk: meta.fiftyTwoWeekLow || l,
      atr: Math.abs(h - l), ema50: prev, ema200: prev,
      hacimAkisi: hacimBaskiHesapla(o, h, l, fiyat)
    };
  } catch (_) {
    return null;
  }
}

async function binance24sHarita() {
  return onbellekli('binance:24hr_all', 12_000, async () => {
    const arr = await getJson('https://data-api.binance.vision/api/v3/ticker/24hr');
    const m = new Map();
    if (Array.isArray(arr)) {
      for (const x of arr) {
        if (x && x.symbol && x.symbol.endsWith('USDT')) m.set(x.symbol.toUpperCase(), x);
      }
    }
    return m;
  });
}

function binanceSatirDonustur(x, kur, harita) {
  const sym = x.symbol.toUpperCase();
  const kod = sym.replace(/USDT$/, '');
  const fiyat = +x.lastPrice;
  const degisim = +x.priceChangePercent;
  const usdHacim = +x.quoteVolume || 0;
  const o = +x.openPrice, h = +x.highPrice, l = +x.lowPrice;
  const baski = hacimBaskiHesapla(o, h, l, fiyat);
  const alis = baski?.alisYuzde ?? 50;
  const yonTahmin = degisim >= 2.0 && alis >= 55 ? 0.45 : (degisim <= -2.0 && alis <= 45 ? -0.45 : (degisim > 0.3 ? 0.18 : (degisim < -0.3 ? -0.18 : 0)));
  const id = 'BINANCE:' + sym;
  return {
    id, kod, ad: kod + ' / USDT', fiyat, degisim,
    hacim: +x.volume || 0, goreceliHacim: usdHacim > 100_000_000 ? 1.4 : (usdHacim > 25_000_000 ? 1.15 : 1.0),
    tv: { s15: yonTahmin, s1: yonTahmin, s2: yonTahmin, s4: yonTahmin, g1: yonTahmin },
    rsi: { s1: Math.min(78, Math.max(22, Math.round(50 + degisim * 2.5))), s2: 50, s4: Math.min(78, Math.max(22, Math.round(50 + degisim * 2))), g1: 50 },
    ayYuksek: h, ayDusuk: l, atr: Math.abs(h - l) * 0.35, ema50: o, ema200: o,
    tlHacim: usdHacim ? usdHacim * kur : null, usdHacim,
    borsalar: borsalarBul(id, kod, harita),
    hacimAkisi: baski
  };
}

async function tumBistTara() {
  return onbellekli('tarama:bist', 60_000, async () => {
    try {
      const body = {
        markets: ['turkey'], symbols: { query: { types: [] } },
        filter: [{ left: 'type', operation: 'equal', right: 'stock' }],
        columns: TARAMA_KOLONLARI, sort: { sortBy: 'market_cap_basic', sortOrder: 'desc' }, range: [0, 2000],
      };
      const j = await getJson('https://scanner.tradingview.com/turkey/scan', {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' },
      });
      return j.data.map(satirCoz);
    } catch (_) {
      // TradingView 403 yedeği: BIST30 ana hisselerini Yahoo Finance'ten paralel çek
      const sonuc = [];
      for (let i = 0; i < BIST_YEDEK_KODLAR.length; i += 6) {
        const grup = BIST_YEDEK_KODLAR.slice(i, i + 6);
        const res = await Promise.all(grup.map(k => yahooTekSatir('BIST:' + k)));
        res.forEach(x => { if (x) sonuc.push(x); });
      }
      return sonuc;
    }
  });
}

let sonUsdTryKuru = 50.2;
async function usdTryKuru() {
  return onbellekli('kur:usdtry', 15 * 60_000, async () => {
    try {
      const res = await sembolleriTara(['FX:USDTRY']);
      if (res && res[0] && res[0].fiyat > 0) {
        sonUsdTryKuru = res[0].fiyat;
      }
    } catch (_) {}
    return sonUsdTryKuru;
  });
}

// Binance & OKX'te listeli USDT paritelerinin hızlı haritası (TradingView 403 olursa resmi Binance/OKX API yedeği)
async function kriptoBorsaHaritasi() {
  return onbellekli('kripto:borsa_haritasi', 10 * 60_000, async () => {
    const [bMap, okxSpot] = await Promise.all([
      binance24sHarita().catch(() => new Map()),
      getJson('https://www.okx.com/api/v5/market/tickers?instType=SPOT').catch(() => null)
    ]);
    const binanceSet = new Set(bMap.keys());
    const okxSet = new Set();
    if (okxSpot && Array.isArray(okxSpot.data)) {
      for (const x of okxSpot.data) {
        if (x && x.instId && x.instId.endsWith('-USDT')) {
          okxSet.add(x.instId.replace('-USDT', 'USDT').toUpperCase());
        }
      }
    }
    return { binanceSet, okxSet };
  });
}

function borsalarBul(id, kod, harita) {
  const s = String(id || '').toUpperCase();
  const isKripto = s.startsWith('BINANCE:') || s.startsWith('OKX:') || s.startsWith('GATE:') || s.startsWith('BYBIT:');
  if (!isKripto) return null;
  const baz = String(kod || s.split(':')[1] || '').toUpperCase().replace(/USDT$/, '') + 'USDT';
  const sonuc = [];
  if (s.startsWith('BINANCE:') || harita?.binanceSet?.has(baz)) sonuc.push('Binance');
  if (s.startsWith('OKX:') || harita?.okxSet?.has(baz)) sonuc.push('OKX');
  return sonuc.length ? sonuc : null;
}

// En yüksek hacimli ilk 80 Binance & OKX Kripto Varlığını Gerçek Zamanlı Tarar (TradingView 403 olursa Binance resmi API yedeği)
async function tumKriptoTara() {
  const [kur, harita] = await Promise.all([usdTryKuru(), kriptoBorsaHaritasi().catch(() => null)]);
  return onbellekli('tarama:kripto_tum', 7_000, async () => {
    try {
      const body = {
        markets: ['crypto'],
        filter: [
          { left: 'exchange', operation: 'equal', right: 'BINANCE' },
          { left: 'name', operation: 'match', right: 'USDT$' },
          { left: 'name', operation: 'nmatch', right: '^(USDC|USD1|XUSD|U|FDUSD|TUSD|EUR|USDP|RLUSD|DAI|AEUR|BFUSD|USDE|WBETH|BNSOL|PAXG|XAUT|RWUSD|NVDAB|TSLAB|SOXSB|SOXLB|SNDKB|ORCLB|MSTRB|AMZNB|AAPLB|GOOGB|COINB|QQQB|AVGOB|SPCXB|METAB|MSFTB|TSMB|NFLXB|AMDB|INTCB|PLTRB|HOOD|CRCLB)USDT$' }
        ],
        columns: [
          'name', 'description', 'close', 'change', 'volume', 'relative_volume_10d_calc',
          'Recommend.All|15', 'Recommend.All|60', 'Recommend.All|120', 'Recommend.All|240', 'Recommend.All',
          'RSI|60', 'RSI|120', 'RSI|240', 'RSI', 'High.1M', 'Low.1M', 'ATR', 'EMA50', 'EMA200', '24h_vol|5',
          'open', 'high', 'low'
        ],
        sort: { sortBy: '24h_vol|5', sortOrder: 'desc' },
        range: [0, 80]
      };
      const j = await getJson('https://scanner.tradingview.com/crypto/scan', {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' }
      });
      return j.data.map(item => {
        const d = item.d;
        const kod = d[0].replace(/USDT$/, '');
        const usdHacim = d[20] || (d[4] && d[2] ? d[4] * d[2] : null);
        return {
          id: item.s,
          kod,
          ad: (d[1] || kod) + ' / USDT',
          fiyat: d[2],
          degisim: d[3],
          hacim: d[4],
          goreceliHacim: d[5],
          tv: { s15: d[6], s1: d[7], s2: d[8], s4: d[9], g1: d[10] },
          rsi: { s1: d[11], s2: d[12], s4: d[13], g1: d[14] },
          ayYuksek: d[15], ayDusuk: d[16],
          atr: d[17], ema50: d[18], ema200: d[19],
          tlHacim: usdHacim ? usdHacim * kur : null,
          usdHacim,
          borsalar: borsalarBul(item.s, kod, harita),
          hacimAkisi: hacimBaskiHesapla(d[21], d[22], d[23], d[2])
        };
      });
    } catch (_) {
      // TradingView 403 yedeği: Binance resmi açık API'den en hacimli 80 kripto
      const bMap = await binance24sHarita();
      return [...bMap.values()]
        .filter(x => !KRIPTO_HARIC_RE.test(x.symbol) && +x.lastPrice > 0 && +x.quoteVolume > 500_000)
        .sort((a, b) => (+b.quoteVolume || 0) - (+a.quoteVolume || 0))
        .slice(0, 80)
        .map(x => binanceSatirDonustur(x, kur, harita));
    }
  });
}

async function sembolleriTara(idler) {
  const tvIdler = idler.filter(id => !id.startsWith('YAHOO:'));
  if (!tvIdler.length) return [];
  const kriptoVar = tvIdler.some(id => id.startsWith('BINANCE:') || id.startsWith('OKX:') || id.startsWith('GATE:') || id.startsWith('BYBIT:'));
  const harita = kriptoVar ? await kriptoBorsaHaritasi().catch(() => null) : null;
  const anahtar = 'tarama:' + [...tvIdler].sort().join(',');
  return onbellekli(anahtar, 7_000, async () => {
    try {
      const body = { symbols: { tickers: tvIdler, query: { types: [] } }, columns: TARAMA_KOLONLARI };
      const j = await getJson('https://scanner.tradingview.com/global/scan', {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' },
      });
      return j.data.map(item => {
        const s = satirCoz(item);
        if (harita) {
          const b = borsalarBul(s.id, s.kod, harita);
          if (b) s.borsalar = b;
        }
        return s;
      });
    } catch (_) {
      // TradingView 403 yedeği: Kriptoları Binance resmi API'den, BIST/Döviz/Emtiayı Yahoo Finance'ten çek
      const bMap = kriptoVar ? await binance24sHarita().catch(() => new Map()) : new Map();
      const kur = sonUsdTryKuru;
      const sonuc = [];
      const yahooBekleyen = [];
      for (const id of tvIdler) {
        if (id.startsWith('BINANCE:') || id.startsWith('OKX:')) {
          const sym = id.split(':')[1].toUpperCase();
          const bItem = bMap.get(sym);
          if (bItem) {
            const s = binanceSatirDonustur(bItem, kur, harita);
            s.id = id;
            sonuc.push(s);
          }
        } else {
          yahooBekleyen.push(id);
        }
      }
      for (let i = 0; i < yahooBekleyen.length; i += 6) {
        const grup = yahooBekleyen.slice(i, i + 6);
        const res = await Promise.all(grup.map(yahooTekSatir));
        res.forEach(x => { if (x) sonuc.push(x); });
      }
      return sonuc;
    }
  });
}

// Tek bir sembolün anlık canlı fiyat ve % değişimini ultra hafif şekilde getirir
async function canliTekFiyat(id) {
  if (!id || id.startsWith('YAHOO:')) return null;
  if (id.startsWith('BINANCE:')) {
    const sym = id.split(':')[1];
    return onbellekli('fiyat:' + id, 1_500, async () => {
      try {
        const j = await getJson(`https://data-api.binance.vision/api/v3/ticker/tradingDay?symbol=${encodeURIComponent(sym)}`);
        if (j && j.lastPrice != null) {
          return { sembol: id, fiyat: +j.lastPrice, degisim: j.priceChangePercent != null ? +j.priceChangePercent : null, zaman: Date.now() };
        }
      } catch (_) {}
      try {
        const j = await getJson(`https://data-api.binance.vision/api/v3/ticker/24hr?symbol=${encodeURIComponent(sym)}`);
        if (j && j.lastPrice != null) {
          return { sembol: id, fiyat: +j.lastPrice, degisim: j.priceChangePercent != null ? +j.priceChangePercent : null, zaman: Date.now() };
        }
      } catch (_) {}
      return null;
    });
  }
  return onbellekli('fiyat:' + id, 2_500, async () => {
    try {
      const body = { symbols: { tickers: [id], query: { types: [] } }, columns: ['close', 'change'] };
      const j = await getJson('https://scanner.tradingview.com/global/scan', {
        method: 'POST', body: JSON.stringify(body), headers: { 'Content-Type': 'text/plain' },
      });
      const item = j?.data?.[0];
      if (item && item.d) return { sembol: id, fiyat: item.d[0], degisim: item.d[1], zaman: Date.now() };
    } catch (_) {}
    const y = await yahooTekSatir(id);
    return y ? { sembol: id, fiyat: y.fiyat, degisim: y.degisim, zaman: Date.now() } : null;
  });
}

async function bistAdlari() {
  const liste = await tumBistTara();
  const m = {};
  liste.forEach(r => { m[r.id] = r.ad; });
  return m;
}

// ---------------- Mum verisi ----------------
// Mum: { t (saniye, UTC), o, h, l, c, v }
async function yahooMum(kod, interval, range) {
  return onbellekli(`yahoo:${kod}:${interval}:${range}`, interval === '1d' ? 10 * 60_000 : 4 * 60_000, async () => {
    const j = await getJson(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(kod)}?interval=${interval}&range=${range}`);
    const r = j.chart && j.chart.result && j.chart.result[0];
    if (!r || !r.timestamp) throw new Error(`${kod} için veri bulunamadı`);
    const q = r.indicators.quote[0];
    const out = [];
    r.timestamp.forEach((t, i) => {
      if (q.close[i] == null || q.open[i] == null) return;
      out.push({ t, o: q.open[i], h: q.high[i], l: q.low[i], c: q.close[i], v: q.volume[i] || 0 });
    });
    return out;
  });
}

async function binanceMum(kod, interval) {
  // api.binance.com ABD sunucularında (Render) 451 engeli verir.
  // data-api.binance.vision ise Binance'in ABD/Render dahil tüm bölgelerden açık resmi piyasa verisi sunucusudur.
  // Yedekler: Binance Vision -> OKX -> Bybit Spot -> Binance.US -> Global Binance -> Yahoo Crypto
  const intervalMap = { '15m': '15m', '1h': '1h', '2h': '2h', '4h': '4h', '1d': '1d', '1w': '1w', '1M': '1M' };
  const intv = intervalMap[interval] || interval;
  const coin = kod.replace(/USDT$/, '');

  return onbellekli(`kripto:${kod}:${intv}`, 2 * 60_000, async () => {
    // 1. Kaynak: Binance Data Vision (Tüm Binance coinleri için ABD/Render engeli olmadan birebir veri)
    try {
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=${kod}&interval=${intv}&limit=300`;
      const j = await getJson(url);
      if (Array.isArray(j) && j.length > 0) {
        return j.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tbv: k[9] != null ? +k[9] : undefined }));
      }
    } catch (_) {}

    // 2. Kaynak: OKX (Yedek)
    try {
      const okxBarMap = { '15m': '15m', '1h': '1H', '2h': '2H', '4h': '4H', '1d': '1D', '1w': '1W', '1M': '1M' };
      const bar = okxBarMap[intv] || '1H';
      const url = `https://www.okx.com/api/v5/market/candles?instId=${coin}-USDT&bar=${bar}&limit=250`;
      const j = await getJson(url);
      if (j && Array.isArray(j.data) && j.data.length > 0) {
        return j.data.slice().reverse().map(k => ({ t: Math.floor(+k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
      }
    } catch (_) {}

    // 2. Kaynak: Bybit Spot (Derin likidite ve tüm altcoinler)
    try {
      const bybitMap = { '15m': '15', '1h': '60', '2h': '120', '4h': '240', '1d': 'D', '1w': 'W', '1M': 'M' };
      const bar = bybitMap[intv] || '60';
      const url = `https://api.bybit.com/v5/market/kline?category=spot&symbol=${kod}&interval=${bar}&limit=200`;
      const j = await getJson(url);
      if (j && j.result && Array.isArray(j.result.list) && j.result.list.length > 0) {
        return j.result.list.slice().reverse().map(k => ({ t: Math.floor(+k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] }));
      }
    } catch (_) {}

    // 3. Kaynak: Binance.US (Render ve ABD sunucularında açık)
    try {
      const url = `https://api.binance.us/api/v3/klines?symbol=${kod}&interval=${intv}&limit=300`;
      const j = await getJson(url);
      if (Array.isArray(j) && j.length > 0) {
        return j.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tbv: k[9] != null ? +k[9] : undefined }));
      }
    } catch (_) {}

    // 4. Kaynak: Global Binance (Türkiye veya yerel bilgisayarda çalışırken)
    try {
      const url = `https://api.binance.com/api/v3/klines?symbol=${kod}&interval=${intv}&limit=300`;
      const j = await getJson(url);
      if (Array.isArray(j) && j.length > 0) {
        return j.map(k => ({ t: Math.floor(k[0] / 1000), o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5], tbv: k[9] != null ? +k[9] : undefined }));
      }
    } catch (_) {}

    // 5. Kaynak: Yahoo Finance Crypto (Yedek, 2s ve 4s mumları birleştirilerek döner)
    try {
      const yahooInterval = (interval === '15m') ? '15m' : (interval === '1d') ? '1d' : (interval === '1w') ? '1wk' : (interval === '1M') ? '1mo' : '60m';
      const yahooRange = (interval === '15m') ? '5d' : (interval === '1d' || interval === '1w' || interval === '1M') ? '2y' : '60d';
      const ym = await yahooMum(`${coin}-USD`, yahooInterval, yahooRange);
      if (ym && ym.length > 0) {
        if (interval === '2h') return birlestir(ym, 2, 0, 24);
        if (interval === '4h') return birlestir(ym, 4, 0, 24);
        return ym;
      }
    } catch (_) {}

    throw new Error(`${kod} için kripto veri kaynağına ulaşılamadı.`);
  });
}

// Saatlik mumları N saatlik mumlara birleştirir (İstanbul saatine göre, seans başına hizalı)
function birlestir(mumlar, N, seansBaslangic = 0, seansBitisSaat = 24) {
  const out = [];
  let aktif = null, aktifAnahtar = null;
  const sonKova = Math.max(0, Math.ceil((seansBitisSaat - seansBaslangic) / N) - 1);
  for (const m of mumlar) {
    const tr = new Date((m.t + 3 * 3600) * 1000);
    const gun = tr.toISOString().slice(0, 10);
    const saat = tr.getUTCHours() + tr.getUTCMinutes() / 60;
    let kova = Math.floor((saat - seansBaslangic) / N);
    kova = Math.min(Math.max(kova, 0), sonKova);
    const anahtar = gun + '#' + kova;
    if (anahtar !== aktifAnahtar) {
      if (aktif) out.push(aktif);
      aktif = { ...m }; aktifAnahtar = anahtar;
    } else {
      aktif.h = Math.max(aktif.h, m.h); aktif.l = Math.min(aktif.l, m.l);
      aktif.c = m.c; aktif.v += m.v;
    }
  }
  if (aktif) out.push(aktif);
  return out;
}

// Günlük mumları haftalık mumlara birleştirir
function haftalik(gunluk) {
  const out = [];
  let aktif = null, hafta = null;
  for (const m of gunluk) {
    const d = new Date(m.t * 1000);
    const pzt = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7)));
    const k = pzt.toISOString().slice(0, 10);
    if (k !== hafta) { if (aktif) out.push(aktif); aktif = { ...m }; hafta = k; }
    else { aktif.h = Math.max(aktif.h, m.h); aktif.l = Math.min(aktif.l, m.l); aktif.c = m.c; aktif.v += m.v; }
  }
  if (aktif) out.push(aktif);
  return out;
}

// Yahoo günlük verisi bazen bugünün mumunu geç ekler: saatlik veriden tamamla
function gunlukTamamla(gunluk, saatlik) {
  const trGun = t => new Date((t + 3 * 3600) * 1000).toISOString().slice(0, 10);
  const out = gunluk.slice();
  const sonGun = out.length ? trGun(out[out.length - 1].t) : '';
  const yeniGunler = new Map();
  for (const m of saatlik) {
    const g = trGun(m.t);
    if (g < sonGun) continue;
    const a = yeniGunler.get(g);
    if (!a) yeniGunler.set(g, { ...m });
    else { a.h = Math.max(a.h, m.h); a.l = Math.min(a.l, m.l); a.c = m.c; a.v += m.v; }
  }
  for (const [g, m] of yeniGunler) {
    if (g === sonGun) {
      const s = out[out.length - 1];
      out[out.length - 1] = { ...s, h: Math.max(s.h, m.h), l: Math.min(s.l, m.l), c: m.c };
    } else out.push(m);
  }
  return out;
}

// Yahoo kaynağı için 5dk / 15dk / 1s / 2s / 4s / 1g / 1h / 1ay mumları
async function yahooSetleri(kod, bist) {
  // Paralel hızlı çekim: 5m, 15m, saatlik, günlük ve 5 yıllık aylık
  const [m5, m15, saatlik, gunluk, aylik] = await Promise.all([
    yahooMum(kod, '5m', '5d').catch(() => []),
    yahooMum(kod, '15m', '5d').catch(() => []),
    yahooMum(kod, '60m', '90d'),
    yahooMum(kod, '1d', '2y'),
    yahooMum(kod, '1mo', '5y').catch(() => [])
  ]);
  const bas = bist ? 10 : 0, bit = bist ? 18 : 24;
  const g1 = gunlukTamamla(gunluk, saatlik);
  return {
    m5: m5.length ? m5 : null,
    m15: m15.length ? m15 : null,
    s1: saatlik,
    s2: birlestir(saatlik, 2, bas, bit),
    s4: birlestir(saatlik, 4, bas, bit),
    g1,
    h1: haftalik(g1),
    ay1: aylik.length ? aylik : null
  };
}

// Gram altın (TL) = Ons altın (USD) × Dolar/TL ÷ 31,1035 – zamanları eşleştirerek
function carpSetleri(a, b, olcek) {
  const bMap = new Map(b.map(m => [m.t, m]));
  let sonB = null;
  const bSirali = b;
  let j = 0;
  const out = [];
  for (const m of a) {
    while (j < bSirali.length && bSirali[j].t <= m.t) { sonB = bSirali[j]; j++; }
    const e = bMap.get(m.t) || sonB;
    if (!e) continue;
    out.push({ t: m.t, o: m.o * e.o * olcek, h: m.h * e.h * olcek, l: m.l * e.l * olcek, c: m.c * e.c * olcek, v: 0 });
  }
  return out;
}

async function mumSetleri(bilgi) {
  const k = bilgi.kaynak;
  if (k.tip === 'pi') {
    // Pi Network için Gate.io / Bitget / OKX veri beslemesi
    const mapIntv = { '15m': '15m', '1h': '1h', '2h': '1h', '4h': '4h', '1d': '1d', '1w': '7d' };
    const intv = mapIntv[arguments[1]] || '1h';
    const j = await getJson(`https://api.gateio.ws/api/v4/spot/candlesticks?currency_pair=PI_USDT&interval=1h&limit=250`);
    const saatlik = j.map(x => ({ t: +x[0], o: +x[5], h: +x[3], l: +x[4], c: +x[2], v: +x[1] }));
    const s2 = birlestir(saatlik, 2, 0, 24);
    const s4 = birlestir(saatlik, 4, 0, 24);
    const g1 = birlestir(saatlik, 24, 0, 24);
    return { m5: saatlik, m15: saatlik, s1: saatlik, s2, s4, g1, h1: haftalik(g1), ay1: null, not: 'Pi Network IOU verisi Gate.io borsasından canlı çekilmektedir.' };
  }
  if (k.tip === 'binance') {
    const [m5, m15, s1, s4, g1, h1, ay1] = await Promise.all([
      '5m', '15m', '1h', '4h', '1d', '1w', '1M'
    ].map(i => binanceMum(k.kod, i)));
    const s2 = birlestir(s1, 2, 0, 24);
    return { m5, m15, s1, s2, s4, g1, h1, ay1, not: null };
  }
  if (k.tip === 'yahoo') {
    const set = await yahooSetleri(k.kod, bilgi.tur === 'bist' || k.kod.endsWith('.IS'));
    return { ...set, not: bilgi.tur === 'bist' ? 'BIST verileri yaklaşık 15 dakika gecikmeli olabilir.' : null };
  }
  if (k.tip === 'gram') {
    const [altin, dolar] = await Promise.all([yahooSetleri('GC=F', false), yahooSetleri('USDTRY=X', false)]);
    const olcek = 1 / 31.1035;
    const set = {};
    for (const tf of ['m5', 'm15', 's1', 's2', 's4', 'g1', 'h1', 'ay1']) {
      if (altin[tf] && dolar[tf]) set[tf] = carpSetleri(altin[tf], dolar[tf], olcek);
    }
    // Sertifika fiyatına ölçekle (TradingView'deki son fiyata göre)
    try {
      const [satir] = await sembolleriTara([bilgi.id]);
      if (satir && satir.fiyat) {
        const oran = satir.fiyat / set.s2[set.s2.length - 1].c;
        for (const tf of ['m5', 'm15', 's1', 's2', 's4', 'g1', 'h1', 'ay1']) {
          if (set[tf]) set[tf] = set[tf].map(m => ({ ...m, o: m.o * oran, h: m.h * oran, l: m.l * oran, c: m.c * oran }));
        }
      }
    } catch (_) { /* ölçek yapılamazsa gram altın TL değerleri kalır */ }
    return { ...set, not: 'Mum verisi gram altından (ons × dolar/TL) türetilmiştir; hacim analizi yapılamaz.' };
  }
  throw new Error('Bilinmeyen veri kaynağı');
}

const BENCH = {
  XU100: { id: 'BIST:XU100', ters: false },
  BTC: { id: 'BINANCE:BTCUSDT', ters: false },
  DXY_TERS: { id: 'TVC:DXY', ters: true },
};

async function benchSetleri(benchKodu) {
  const b = BENCH[benchKodu];
  if (!b) return null;
  const bilgi = sembolBilgisi(b.id);
  try { return { ...(await mumSetleri(bilgi)), ters: b.ters, ad: bilgi.ad }; } catch (_) { return null; }
}

// ---------------- Sembol arama ----------------
async function kriptoVarMi(taban) {
  try {
    const j = await getJson(`https://api.binance.us/api/v3/ticker/price?symbol=${taban}USDT`);
    if (j && j.price) return true;
  } catch (_) {}
  try {
    const j = await getJson(`https://www.okx.com/api/v5/market/ticker?instId=${taban}-USDT`);
    if (j && Array.isArray(j.data) && j.data.length > 0) return true;
  } catch (_) {}
  return false;
}

const norm = s => String(s || '').toLocaleUpperCase('tr-TR')
  .replace(/İ/g, 'I').replace(/Ş/g, 'S').replace(/Ğ/g, 'G').replace(/Ü/g, 'U').replace(/Ö/g, 'O').replace(/Ç/g, 'C');
const ESANLAMLI = { 
  DOLAR: 'USD', 
  EURO: 'EUR', 
  AVRO: 'EUR', 
  ONS: 'XAU', 
  BITCOIN: 'BTC', 
  ETHEREUM: 'ETH',
  KASPA: 'KAS',
  RIPPLE: 'XRP',
  CARDANO: 'ADA',
  POLKADOT: 'DOT',
  AVALANCHE: 'AVAX'
};

async function ara(q) {
  const s = norm(q.trim());
  if (!s) return [];
  const sonuc = [];
  
  // 1. Ekstra Semboller (Altın, Petrol, Döviz vb.)
  for (const [id, b] of Object.entries(EKSTRA)) {
    if (norm(id).includes(s) || norm(b.ad).includes(s) || (ESANLAMLI[s] && id.includes(ESANLAMLI[s]))) {
      sonuc.push({ id, ad: b.ad, tur: b.tur });
    }
  }

  // 2. BIST Hisseleri
  try {
    const bist = await tumBistTara();
    bist.filter(r => norm(r.kod).startsWith(s) || norm(r.ad).includes(s))
      .slice(0, 20).forEach(r => { 
        if (!sonuc.find(x => x.id === r.id)) sonuc.push({ id: r.id, ad: r.ad, tur: 'bist' }); 
      });
  } catch (_) {}

  // 3. Devasa Binance ve OKX Kripto Havuzu (540+ Coin)
  const arananKripto = ESANLAMLI[s] || s;
  const kriptoAdaylari = (KRIPTO_HAVUZ || []).filter(c => norm(c).includes(arananKripto));

  kriptoAdaylari.slice(0, 25).forEach(c => {
    const sembolId = (c === 'PI') ? 'GATE:PIUSDT' : `BINANCE:${c}USDT`;
    if (!sonuc.find(x => x.id === sembolId)) {
      sonuc.push({
        id: sembolId,
        ad: `${c} / USDT (Binance & OKX Kripto)`,
        tur: 'kripto'
      });
    }
  });

  return sonuc.slice(0, 45);
}

// OKX Açık Pozisyon (Open Interest) + Binance Vadeli Fonlama Oranı (Funding Rate) Toplu Haritası
const _oiBazHarita = new Map();
async function vadeliPiyasaHaritasi() {
  return onbellekli('vadeli:piyasa_harita', 25_000, async () => {
    const harita = {};
    const [okxOi, binancePi] = await Promise.all([
      getJson('https://www.okx.com/api/v5/public/open-interest?instType=SWAP').catch(() => null),
      getJson('https://fapi.binance.com/fapi/v1/premiumIndex').catch(() => null)
    ]);

    const simdi = Date.now();
    if (okxOi && Array.isArray(okxOi.data)) {
      for (const item of okxOi.data) {
        if (!item.instId || !item.instId.endsWith('-USDT-SWAP')) continue;
        const sym = item.instId.replace('-USDT-SWAP', 'USDT').toUpperCase();
        const oiUsd = item.oiUsd != null ? +item.oiUsd : 0;
        let oiDegisimPct = null;
        const baz = _oiBazHarita.get(sym);
        if (baz && baz.oiUsd > 0) {
          oiDegisimPct = +(((oiUsd - baz.oiUsd) / baz.oiUsd) * 100).toFixed(2);
          if (simdi - baz.ts > 15 * 60_000) _oiBazHarita.set(sym, { oiUsd, ts: simdi });
        } else if (oiUsd > 0) {
          _oiBazHarita.set(sym, { oiUsd, ts: simdi });
        }
        harita[sym] = { ...(harita[sym] || {}), oiUsd, oiDegisimPct, okxSwap: true };
      }
    }

    if (Array.isArray(binancePi)) {
      for (const item of binancePi) {
        if (!item.symbol || !item.symbol.endsWith('USDT')) continue;
        const sym = item.symbol.toUpperCase();
        const fundingPct = item.lastFundingRate != null ? +(+item.lastFundingRate * 100).toFixed(4) : null;
        harita[sym] = { ...(harita[sym] || {}), fundingPct };
      }
    }

    return harita;
  });
}

module.exports = { tumBistTara, tumKriptoTara, sembolleriTara, canliTekFiyat, vadeliPiyasaHaritasi, bistAdlari, mumSetleri, benchSetleri, ara };
