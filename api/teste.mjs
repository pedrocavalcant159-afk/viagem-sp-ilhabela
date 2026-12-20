// node api/teste.mjs — confere a validação da busca (não gasta busca da SerpApi)
import assert from "node:assert/strict";
process.env.SERPAPI_KEY ||= "teste";
process.env.CACHE_DIR = "/tmp/viagem-api-teste";
const { validar } = await import("./server.mjs");
const q = o => validar(new URLSearchParams(o));

const ok = q({ de: "vix", para: "SAO", ida: "2027-04-19", volta: "2027-04-27", adultos: "2" });
assert.equal(ok.de, "VIX");
assert.equal(ok.para, "GRU,CGH,VCP");
assert.equal(ok.adultos, 2);
assert.equal(q({ de: "VIX", para: "GRU", ida: "2027-04-19" }).volta, "");           // só ida
assert.ok(q({ de: "VIX", para: "GRU", ida: "2020-01-01" }).erro);                   // passado
assert.ok(q({ de: "VIX", para: "GRU", ida: "2027-04-19", volta: "2027-04-10" }).erro); // volta antes da ida
assert.ok(q({ de: "VIX&x=1", para: "GRU", ida: "2027-04-19" }).erro);              // injeção
assert.ok(q({ de: "VIX", para: "GRU", ida: "2027-04-19", adultos: "9" }).erro);
console.log("ok: validação");

const { validarHotel, resumirHotel } = await import("./server.mjs");
const h = o => validarHotel(new URLSearchParams(o));
assert.equal(h({ cidade: "Ilhabela", entrada: "2027-04-20", saida: "2027-04-28", adultos: "2" }).cidade, "Ilhabela");
assert.equal(h({ cidade: "São Sebastião", entrada: "2027-04-20", saida: "2027-04-28", tipo: "casa" }).casa, true);
assert.ok(h({ cidade: "Ilhabela", entrada: "2027-04-28", saida: "2027-04-20" }).erro);   // saída antes
assert.ok(h({ cidade: "<script>", entrada: "2027-04-20", saida: "2027-04-28" }).erro);
const r = resumirHotel({ name: "X", type: "vacation rental", total_rate: { extracted_lowest: 1224 }, rate_per_night: { extracted_lowest: 153 },
  prices: [{ source: "Booking.com", rate_per_night: { extracted_lowest: 153 }, free_cancellation: true }] });
assert.deepEqual([r.tipo, r.total, r.sites[0].site, r.sites[0].cancela], ["casa", 1224, "Booking.com", true]);
console.log("ok: hotéis");

const { resumirLugar, validarLugar } = await import("./server.mjs");
assert.equal(validarLugar(new URLSearchParams({ q: "Arraial d'Ajuda" })).lugar, "Arraial d'Ajuda");
assert.ok(validarLugar(new URLSearchParams({ q: "x&api_key=1" })).erro);
assert.deepEqual(resumirLugar({ suggestions: [{ name: "Arraial d'Ajuda", type: "city", airports: [{ name: "Aeroporto de Porto Seguro", id: "BPS", city: "Porto Seguro", distance: "5 km" }] }] }),
  { lugar: "Arraial d'Ajuda", codigo: "BPS", aeroporto: "Aeroporto de Porto Seguro", cidade: "Porto Seguro", distancia: "5 km" });
assert.ok(resumirLugar({ suggestions: [{ name: "Lugar", type: "city", airports: [] }] }).erro);
console.log("ok: aeroporto da cidade");
