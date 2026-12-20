// Motor de busca de voos do site da viagem: recebe a busca do site, pergunta ao
// Google Flights pela SerpApi e devolve só o que a tela usa. A chave fica no
// servidor (SERPAPI_KEY, vinda de ~/.config/viagem/serpapi.env), nunca no site.
import http from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const KEY = process.env.SERPAPI_KEY;
const PORT = +(process.env.PORT || 3101);
const CACHE = process.env.CACHE_DIR || path.join(process.env.HOME, ".cache/viagem-api");
const HORAS_CACHE = 6;
// shortcut: limite diário simples contra quem descobrir o endereço; o plano grátis tem 250 buscas/mês
const LIMITE_DIA = +(process.env.LIMITE_DIA || 40);
const ORIGENS = ["https://pedrocavalcant159-afk.github.io", "http://localhost:8080"];
const CIDADES = { SAO: "GRU,CGH,VCP", RIO: "GIG,SDU" };

if (!KEY) { console.error("falta SERPAPI_KEY"); process.exit(1); }
fs.mkdirSync(CACHE, { recursive: true, mode: 0o700 });

const hoje = () => new Date().toISOString().slice(0, 10);
const contador = path.join(CACHE, "uso.json");
function gastar() {
  let u = {};
  try { u = JSON.parse(fs.readFileSync(contador, "utf8")); } catch {}
  if (u.dia !== hoje()) u = { dia: hoje(), n: 0 };
  if (u.n >= LIMITE_DIA) return false;
  u.n++; fs.writeFileSync(contador, JSON.stringify(u));
  return true;
}

const data = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !isNaN(Date.parse(v)) && v >= hoje() ? v : null;

export function validar(q) {
  const aero = v => { v = String(v || "").toUpperCase().replace(/\s/g, "");
    v = CIDADES[v] || v; return /^[A-Z]{3}(,[A-Z]{3}){0,3}$/.test(v) ? v : null; };
  const de = aero(q.get("de")), para = aero(q.get("para")), ida = data(q.get("ida"));
  const volta = q.get("volta") ? data(q.get("volta")) : "";
  const adultos = +q.get("adultos") || 1;
  if (!de || !para) return { erro: "Aeroporto inválido. Use o código de 3 letras, como VIX ou GRU." };
  if (!ida) return { erro: "Data de ida inválida." };
  if (volta === null || (volta && volta < ida)) return { erro: "Data de volta inválida." };
  if (adultos < 1 || adultos > 6) return { erro: "Escolha de 1 a 6 adultos." };
  return { de, para, ida, volta, adultos };
}

const lugarOk = v => /^[\p{L}\s.,'-]{2,60}$/u.test(v);

export function validarLugar(q) {
  const lugar = String(q.get("q") || "").trim();
  return lugarOk(lugar) ? { lugar } : { erro: "Cidade inválida." };
}

export function validarHotel(q) {
  const cidade = String(q.get("cidade") || "").trim();
  const entrada = data(q.get("entrada")), saida = data(q.get("saida"));
  const adultos = +q.get("adultos") || 1;
  if (!lugarOk(cidade)) return { erro: "Cidade inválida." };
  if (!entrada || !saida || saida <= entrada) return { erro: "Datas de entrada e saída inválidas." };
  if (adultos < 1 || adultos > 6) return { erro: "Escolha de 1 a 6 adultos." };
  return { cidade, entrada, saida, adultos, casa: q.get("tipo") === "casa" };
}

// chama a SerpApi com cache em disco e limite diário; devolve o JSON cru ou { erro }
async function serp(obj) {
  const params = new URLSearchParams({ ...obj, currency: "BRL", hl: "pt-br", gl: "br", api_key: KEY });
  const id = crypto.createHash("sha1").update(params.toString()).digest("hex");
  const arq = path.join(CACHE, id + ".json");
  try {
    const st = fs.statSync(arq);
    if (Date.now() - st.mtimeMs < HORAS_CACHE * 3600e3) return { ...JSON.parse(fs.readFileSync(arq, "utf8")), cache: true };
  } catch {}
  if (!gastar()) return { erro: "Limite de buscas de hoje atingido. Tente amanhã.", status: 429 };
  const r = await fetch("https://serpapi.com/search.json?" + params, { signal: AbortSignal.timeout(60000) });
  const d = await r.json().catch(() => ({ error: "resposta inválida" }));
  if (d.error) {
    if (/hasn't returned any results/i.test(d.error)) return { vazio: true }; // sem resultados não é falha
    console.error("serpapi:", d.error);
    return { erro: "O serviço de busca não respondeu. Tente de novo em instantes.", status: 502 };
  }
  fs.writeFileSync(arq, JSON.stringify(d));
  return { ...d, cache: false };
}

const hora = s => (s || "").slice(11, 16);
function resumir(o) {
  const f = o.flights || [];
  const ini = f[0] || {}, fim = f[f.length - 1] || {};
  return {
    preco: o.price ?? null,
    cia: [...new Set(f.map(x => x.airline))].join(" + "),
    logo: o.airline_logo || ini.airline_logo || "",
    voos: f.map(x => x.flight_number).join(" · "),
    sai: { aero: ini.departure_airport?.id, hora: hora(ini.departure_airport?.time), dia: (ini.departure_airport?.time || "").slice(0, 10) },
    chega: { aero: fim.arrival_airport?.id, hora: hora(fim.arrival_airport?.time), dia: (fim.arrival_airport?.time || "").slice(0, 10) },
    duracao: o.total_duration ?? null,
    escalas: (o.layovers || []).map(l => ({ aero: l.id, cidade: l.name, min: l.duration })),
    aviao: ini.airplane || "",
    extras: (ini.extensions || []).slice(0, 3),
  };
}

async function buscarVoos(p) {
  const q = { engine: "google_flights", departure_id: p.de, arrival_id: p.para, outbound_date: p.ida,
    type: p.volta ? "1" : "2", adults: String(p.adultos) };
  if (p.volta) q.return_date = p.volta;
  const d = await serp(q);
  if (d.erro) return d;
  const voos = [...(d.best_flights || []), ...(d.other_flights || [])].map(resumir)
    .filter(v => v.preco != null).sort((a, b) => a.preco - b.preco);
  return { voos, insight: d.price_insights || null, google: d.search_metadata?.google_flights_url || "", cache: d.cache };
}

export function resumirHotel(h) {
  return {
    nome: h.name, tipo: h.type === "hotel" ? "hotel" : "casa",
    nota: h.overall_rating ?? null, avaliacoes: h.reviews ?? null, estrelas: h.extracted_hotel_class ?? null,
    diaria: h.rate_per_night?.extracted_lowest ?? null, total: h.total_rate?.extracted_lowest ?? null,
    foto: h.images?.[0]?.thumbnail || "", link: h.link || "",
    sites: (h.prices || []).map(x => ({ site: x.source, diaria: x.rate_per_night?.extracted_lowest ?? null, cancela: !!x.free_cancellation })).slice(0, 4),
    comodidades: (h.amenities || []).slice(0, 6),
    mapa: h.gps_coordinates ? `https://www.google.com/maps?q=${h.gps_coordinates.latitude},${h.gps_coordinates.longitude}` : "",
  };
}

async function buscarHoteis(p) {
  const q = { engine: "google_hotels", q: p.cidade, check_in_date: p.entrada, check_out_date: p.saida, adults: String(p.adultos), sort_by: "3" };
  if (p.casa) q.vacation_rentals = "true";
  const d = await serp(q);
  if (d.erro) return d;
  const hoteis = (d.properties || []).map(resumirHotel).filter(h => h.total != null);
  return { hoteis, google: d.search_metadata?.google_hotels_url || "", cache: d.cache };
}

// acha o aeroporto mais perto de qualquer cidade digitada (ex.: Arraial d'Ajuda -> BPS, 5 km)
export function resumirLugar(d) {
  for (const s of d.suggestions || []) {
    const a = s.airports?.[0] || (s.type === "airport" ? { id: s.id, name: s.name, city: s.name } : null);
    if (a && /^[A-Z]{3}$/.test(a.id)) return { lugar: s.name, codigo: a.id, aeroporto: a.name, cidade: a.city || s.name, distancia: a.distance || "" };
  }
  return { erro: "Não achei aeroporto para essa cidade. Confira o nome." };
}

async function buscarLugar(p) {
  const d = await serp({ engine: "google_flights_autocomplete", q: p.lugar });
  return d.erro ? d : resumirLugar(d);
}

const server = http.createServer(async (req, res) => {
  const origem = req.headers.origin;
  const headers = { "Content-Type": "application/json; charset=utf-8", "Vary": "Origin", "Cache-Control": "no-store" };
  if (ORIGENS.includes(origem)) headers["Access-Control-Allow-Origin"] = origem;
  const responder = (st, obj) => { res.writeHead(st, headers); res.end(JSON.stringify(obj)); };

  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return responder(204, {});
  if (url.pathname === "/saude") return responder(200, { ok: true });
  const rota = { "/voos": [validar, buscarVoos], "/hoteis": [validarHotel, buscarHoteis], "/aeroporto": [validarLugar, buscarLugar] }[url.pathname];
  if (req.method !== "GET" || !rota) return responder(404, { erro: "não encontrado" });
  if (origem && !ORIGENS.includes(origem)) return responder(403, { erro: "origem não permitida" });

  const p = rota[0](url.searchParams);
  if (p.erro) return responder(400, p);
  try {
    const out = await rota[1](p);
    responder(out.status || (out.erro ? 400 : 200), out);
  } catch (e) {
    console.error(e);
    responder(502, { erro: "Falha na busca. Tente de novo." });
  }
});

if (process.argv[1] === new URL(import.meta.url).pathname) server.listen(PORT, "127.0.0.1", () => console.log("viagem-api em", PORT));
