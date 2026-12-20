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
