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

export function validar(q) {
  const aero = v => { v = String(v || "").toUpperCase().replace(/\s/g, "");
    v = CIDADES[v] || v; return /^[A-Z]{3}(,[A-Z]{3}){0,3}$/.test(v) ? v : null; };
  const data = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") && !isNaN(Date.parse(v)) && v >= hoje() ? v : null;
  const de = aero(q.get("de")), para = aero(q.get("para")), ida = data(q.get("ida"));
  const volta = q.get("volta") ? data(q.get("volta")) : "";
  const adultos = +q.get("adultos") || 1;
  if (!de || !para) return { erro: "Aeroporto inválido. Use o código de 3 letras, como VIX ou GRU." };
  if (!ida) return { erro: "Data de ida inválida." };
  if (volta === null || (volta && volta < ida)) return { erro: "Data de volta inválida." };
  if (adultos < 1 || adultos > 6) return { erro: "Escolha de 1 a 6 adultos." };
  const token = q.get("token") || "";
  if (token.length > 2000) return { erro: "Busca inválida." };
  return { de, para, ida, volta, adultos, token };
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
    token: o.departure_token || "",
  };
}

async function buscar(p) {
  const params = new URLSearchParams({ engine: "google_flights", departure_id: p.de, arrival_id: p.para,
    outbound_date: p.ida, type: p.volta ? "1" : "2", adults: String(p.adultos),
    currency: "BRL", hl: "pt-br", gl: "br", api_key: KEY });
  if (p.volta) params.set("return_date", p.volta);
  if (p.token) params.set("departure_token", p.token);

  const id = crypto.createHash("sha1").update(params.toString()).digest("hex");
  const arq = path.join(CACHE, id + ".json");
  try {
    const st = fs.statSync(arq);
    if (Date.now() - st.mtimeMs < HORAS_CACHE * 3600e3) return { ...JSON.parse(fs.readFileSync(arq, "utf8")), cache: true };
  } catch {}

  if (!gastar()) return { erro: "Limite de buscas de hoje atingido. Tente amanhã.", status: 429 };
  const r = await fetch("https://serpapi.com/search.json?" + params, { signal: AbortSignal.timeout(60000) });
  const d = await r.json().catch(() => ({}));
  if (d.error) {
    // "sem resultados" não é erro do servidor
    if (/hasn't returned any results/i.test(d.error)) return { voos: [], buscado_em: new Date().toISOString() };
    console.error("serpapi:", d.error);
    return { erro: "O serviço de busca não respondeu. Tente de novo em instantes.", status: 502 };
  }
  const voos = [...(d.best_flights || []).map(o => ({ ...resumir(o), destaque: true })), ...(d.other_flights || []).map(resumir)]
    .filter(v => v.preco != null).sort((a, b) => a.preco - b.preco);
  const out = { voos, insight: d.price_insights || null, google: d.search_metadata?.google_flights_url || "", buscado_em: new Date().toISOString() };
  fs.writeFileSync(arq, JSON.stringify(out));
  return { ...out, cache: false };
}

const server = http.createServer(async (req, res) => {
  const origem = req.headers.origin;
  const headers = { "Content-Type": "application/json; charset=utf-8", "Vary": "Origin", "Cache-Control": "no-store" };
  if (ORIGENS.includes(origem)) headers["Access-Control-Allow-Origin"] = origem;
  const responder = (st, obj) => { res.writeHead(st, headers); res.end(JSON.stringify(obj)); };

  const url = new URL(req.url, "http://x");
  if (req.method === "OPTIONS") return responder(204, {});
  if (url.pathname === "/saude") return responder(200, { ok: true });
  if (req.method !== "GET" || url.pathname !== "/voos") return responder(404, { erro: "não encontrado" });
  if (origem && !ORIGENS.includes(origem)) return responder(403, { erro: "origem não permitida" });

  const p = validar(url.searchParams);
  if (p.erro) return responder(400, p);
  try {
    const out = await buscar(p);
    responder(out.status || (out.erro ? 400 : 200), out);
  } catch (e) {
    console.error(e);
    responder(502, { erro: "Falha ao buscar os voos. Tente de novo." });
  }
});

if (process.argv[1] === new URL(import.meta.url).pathname) server.listen(PORT, "127.0.0.1", () => console.log("viagem-api em", PORT));
