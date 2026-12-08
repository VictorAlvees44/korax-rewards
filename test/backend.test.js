import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const codigo = readFileSync(new URL("../google-apps-script/Code.gs", import.meta.url), "utf8");
const config = JSON.parse(readFileSync(new URL("../config.json", import.meta.url), "utf8"));
const uuid = (valor) => `${valor.toString(16).padStart(8, "0")}-0000-4000-8000-000000000000`;

function backend(gerarUuid = () => uuid(0)) {
  const propriedades = new Map([["ROULETTE_RELAY_SECRET", "segredo-de-teste-com-mais-de-trinta-e-dois-caracteres"]]);
  const cache = new Map();
  const contexto = vm.createContext({
    Utilities: {
      getUuid: gerarUuid,
      DigestAlgorithm: { SHA_256: "SHA_256" },
      Charset: { UTF_8: "UTF_8" },
      computeDigest: (_, valor) => Array.from({ length: 32 }, (__, indice) => (String(valor).charCodeAt(indice % String(valor).length) || indice) - 128),
      computeHmacSha256Signature: (valor, chave) => [...createHmac("sha256", chave).update(valor).digest()].map((byte) => byte > 127 ? byte - 256 : byte),
      base64EncodeWebSafe: (valor) => Buffer.from(typeof valor === "string" ? valor : valor.map((byte) => byte & 255)).toString("base64url"),
      base64DecodeWebSafe: (valor) => [...Buffer.from(valor, "base64url")],
      newBlob: (bytes) => ({ getDataAsString: () => Buffer.from(bytes).toString("utf8") })
    },
    PropertiesService: { getScriptProperties: () => ({
      getProperty: (chave) => propriedades.get(chave) || "",
      setProperty: (chave, valor) => propriedades.set(chave, valor),
      deleteProperty: (chave) => propriedades.delete(chave)
    }) },
    CacheService: { getScriptCache: () => ({
      put: (chave, valor) => cache.set(chave, valor),
      get: (chave) => cache.get(chave) || null
    }) },
    __properties: propriedades,
    __cache: cache
  });
  vm.runInContext(codigo, contexto);
  return contexto;
}

test("somente a sessão assinada da conta Workspace autorizada libera o painel", () => {
  const ctx = backend();
  const propriedades = new Map([
    ["ADMIN_EMAIL", "admin@koraxbrasil.com.br"],
    ["ADMIN_TOKEN_SECRET", "segredo-interno-de-teste-com-mais-de-32-caracteres"]
  ]);
  ctx.PropertiesService = { getScriptProperties: () => ({
    getProperty: (chave) => propriedades.get(chave) || "",
    setProperty: (chave, valor) => propriedades.set(chave, valor)
  }) };

  const token = ctx.emitirTokenAdmin("admin@koraxbrasil.com.br");
  assert.equal(ctx.exigirAdmin(token), "admin@koraxbrasil.com.br");
  assert.throws(() => ctx.exigirAdmin(token.replace(/.$/, token.endsWith("A") ? "B" : "A")), /inválida/);

  const tokenOutraConta = ctx.emitirTokenAdmin("outra@koraxbrasil.com.br");
  assert.throws(() => ctx.exigirAdmin(tokenOutraConta), /não possui acesso/);
  assert.throws(() => ctx.exigirAdmin("antigo-segredo-compartilhado"), /inválida/);
});

test("o servidor rejeita a sobra de 32 bits e mantém chances iguais", () => {
  const valores = [0xffffffff, 0xfffffffe, 7];
  const ctx = backend(() => uuid(valores.shift()));
  assert.equal(ctx.indiceAleatorioSeguro(6), 1);
  assert.equal(valores.length, 0);
});

test("todos os índices podem ser selecionados no servidor, de 2 a 50 prêmios", () => {
  let valor = 0;
  const ctx = backend(() => uuid(valor));
  for (let tamanho = 2; tamanho <= 50; tamanho++) {
    for (valor = 0; valor < tamanho; valor++) assert.equal(ctx.indiceAleatorioSeguro(tamanho), valor);
  }
});

test("o servidor rejeita tamanho inválido ou falha na fonte aleatória", () => {
  const ctx = backend(() => "uuid inválido");
  for (const tamanho of [0, -1, 1.5, 51, NaN]) {
    assert.throws(() => ctx.indiceAleatorioSeguro(tamanho), /Quantidade/);
  }
  assert.throws(() => ctx.indiceAleatorioSeguro(6), /fonte aleatória/);
});

test("o servidor recusa publicar cores iguais, sem ocultar perfis legados", () => {
  const ctx = backend();
  const repetida = structuredClone(config);
  repetida.premios[1].cor = repetida.premios[0].cor.toLowerCase();
  assert.throws(() => ctx.validarENormalizarConfig(repetida), /cores/);
  assert.equal(ctx.validarENormalizarConfig(repetida, true).premios.length, config.premios.length);
});

test("a configuração do servidor descarta pesos legados", () => {
  const ctx = backend();
  const entrada = structuredClone(config);
  entrada.premios[0].peso = 999;
  const normalizada = ctx.validarENormalizarConfig(entrada);
  assert.equal("peso" in normalizada.premios[0], false);
});

test("o servidor mantém os três áudios oficiais em todos os perfis", () => {
  const ctx = backend();
  const entrada = structuredClone(config);
  entrada.sons = { giro: "data:audio/mpeg;base64,alterado", vitoria: "https://example.com/outro.mp3", derrota: "", clique: "x", parada: "y" };
  const normalizada = JSON.parse(JSON.stringify(ctx.validarENormalizarConfig(entrada)));
  assert.deepEqual(normalizada.sons, {
    giro: "assets/audio/roleta-girando.mp3",
    vitoria: "assets/audio/palmas.mp3",
    derrota: "assets/audio/naruto-sad.mp3",
    clique: "",
    parada: ""
  });
});

test("o nome só entra no envelope assinado das TVs e fica fora da consulta pública", () => {
  const ctx = backend();
  const cache = new Map();
  const propriedades = new Map([["ROULETTE_RELAY_SECRET", "segredo-ficticio-teste-tv"]]);
  ctx.CacheService = { getScriptCache: () => ({
    put: (chave, valor) => cache.set(chave, valor),
    get: (chave) => cache.get(chave) || null
  }) };
  ctx.PropertiesService = { getScriptProperties: () => ({
    getProperty: (chave) => propriedades.get(chave) || "",
    setProperty: (chave, valor) => propriedades.set(chave, valor)
  }) };
  ctx.tentarPublicarEventoGiro({
    idGiro: "1234567890abcdef",
    nome: "Nome que não pode vazar",
    perfil: "Comercial",
    premio: config.premios[0],
    premios: config.premios
  });
  const evento = JSON.parse(JSON.stringify(ctx.obterUltimoGiro("Comercial")));
  assert.equal(evento.idGiro, "1234567890abcdef");
  assert.equal(evento.premio.id, config.premios[0].id);
  assert.equal(evento.premios.length, config.premios.length);
  assert.equal(evento.iniciarEm - Date.parse(evento.criadoEm), 1200);
  assert.equal(evento.idEvento, `${evento.idGiro}_${evento.iniciarEm}`);
  assert.equal("nome" in evento, false);
  assert.doesNotMatch(JSON.stringify(evento), /Nome que não pode vazar/);
  const envelope = ctx.assinarEnvelopeRelay(evento, "Participante fictício");
  const payload = Buffer.from(envelope.split(".")[0], "base64url").toString("utf8");
  assert.equal(JSON.parse(payload).nomeParticipante, "Participante fictício");
  assert.equal(JSON.parse(payload).idEvento, evento.idEvento);

  const repetidoAntesDoInicio = JSON.parse(JSON.stringify(ctx.tentarPublicarEventoGiro({
    idGiro: "1234567890abcdef",
    nome: "Outro nome que não pode vazar",
    perfil: "Comercial",
    premio: config.premios[0],
    premios: config.premios
  })));
  assert.equal(repetidoAntesDoInicio.idEvento, evento.idEvento);
  assert.equal(repetidoAntesDoInicio.iniciarEm, evento.iniciarEm);

  const eventoGlobal = JSON.parse(JSON.stringify(ctx.obterUltimoGiro("")));
  assert.equal(eventoGlobal.idGiro, "1234567890abcdef");
  assert.equal(eventoGlobal.perfil, "Comercial");

  cache.clear();
  const eventoRecuperado = JSON.parse(JSON.stringify(ctx.obterUltimoGiro("Comercial")));
  assert.equal(eventoRecuperado.idGiro, "1234567890abcdef");
  assert.equal(eventoRecuperado.premio.id, config.premios[0].id);
  assert.equal(eventoRecuperado.iniciarEm, evento.iniciarEm);
  assert.equal(eventoRecuperado.idEvento, evento.idEvento);
  assert.equal("premios" in eventoRecuperado, false);
  assert.equal("nomeParticipante" in eventoRecuperado, false);
  assert.doesNotMatch(JSON.stringify(eventoRecuperado), /Nome que não pode vazar/);
  assert.equal(ctx.obterUltimoGiro("").idGiro, "1234567890abcdef");
});

test("o prêmio enviado pelo visitante não controla o sorteio oficial", () => {
  const ctx = backend();
  const linhas = [];
  const controle = [];
  let sorteios = 0;
  ctx.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
  ctx.buscarGiroRecente = () => null;
  ctx.aplicarLimiteDeGiros = () => {};
  ctx.obterConfigAtivo = () => ({ nome: "Comercial", config });
  ctx.indiceAleatorioSeguro = (quantidade) => { assert.equal(quantidade, config.premios.length); sorteios++; return 2; };
  ctx.Session = { getScriptTimeZone: () => "America/Sao_Paulo" };
  ctx.Utilities.formatDate = (_, __, formato) => formato === "dd/MM/yyyy" ? "03/09/2026" : "12:00:00";
  ctx.obterAbaRegistrosDoMes = () => ({ appendRow: (linha) => linhas.push(linha) });
  ctx.garantirCabecalhoAtual = () => {};
  ctx.obterAbaControle = () => ({ appendRow: (linha) => controle.push(linha) });
  ctx.enviarEmailNotificacao = () => {};

  const resultado = ctx.sortearERegistrarGiro({
    idGiro: "1234567890abcdef", clienteId: "cliente-local", nome: "Teste local",
    premio: "Prêmio inventado", tipo: "negativo"
  });
  assert.equal(resultado.dados.premio.id, config.premios[2].id);
  assert.equal(resultado.dados.perfil, "Comercial");
  assert.equal(linhas.length, 0);
  assert.equal(controle.length, 0);
  assert.ok(Array.from(ctx.__properties.keys()).some((chave) => chave.startsWith("giro_recente_")));
  assert.equal(sorteios, 1);

  ctx.buscarGiroRecente = () => ({ ...resultado.dados, registradoEm: new Date("2026-09-03T12:00:00Z") });
  ctx.respostaGiroExistente = () => resultado;
  const repetido = ctx.sortearERegistrarGiro({ idGiro: "1234567890abcdef", clienteId: "cliente-local", nome: "Teste local" });
  assert.equal(repetido, resultado);
  assert.equal(linhas.length, 0);
  assert.equal(sorteios, 1);
});

test("o servidor sorteia somente dentro do perfil salvo que foi selecionado", () => {
  const ctx = backend();
  const perfilEscolhido = structuredClone(config);
  perfilEscolhido.premios[0].nome = "Item exclusivo da feira";
  ctx.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
  ctx.buscarGiroRecente = () => null;
  ctx.aplicarLimiteDeGiros = () => {};
  ctx.obterPerfilPublico = (nome) => {
    assert.equal(nome, "Feira Korax");
    return { nome, config: perfilEscolhido };
  };
  ctx.indiceAleatorioSeguro = () => 0;
  ctx.Session = { getScriptTimeZone: () => "America/Sao_Paulo" };
  ctx.Utilities.formatDate = (_, __, formato) => formato === "dd/MM/yyyy" ? "03/09/2026" : "12:00:00";
  ctx.obterAbaRegistrosDoMes = () => ({ appendRow() {} });
  ctx.garantirCabecalhoAtual = () => {};
  ctx.obterAbaControle = () => ({ appendRow() {} });
  ctx.enviarEmailNotificacao = () => {};

  const resultado = ctx.sortearERegistrarGiro({
    idGiro: "abcdef1234567890", clienteId: "cliente-local", nome: "Teste local", perfil: "Feira Korax",
    premio: "Resultado forjado"
  });
  assert.equal(resultado.dados.perfil, "Feira Korax");
  assert.equal(resultado.dados.premio.nome, "Item exclusivo da feira");
});

test("o cache evita reler o Drive a cada giro e o registro persistente cabe com 50 prêmios", () => {
  const ctx = backend();
  let leituras = 0;
  const grande = structuredClone(config);
  grande.premios = Array.from({ length: 50 }, (_, indice) => ({
    id: `p${indice}`, nome: `Prêmio ${indice}`, cor: "#112233", descricao: "x".repeat(240)
  }));
  ctx.obterPerfilPublico = (nome) => { leituras++; return { nome, config: grande }; };
  ctx.obterPerfilParaGiro("Comercial");
  ctx.obterPerfilParaGiro("Comercial");
  assert.equal(leituras, 1);
  ctx.registrarGiroRecente({ idGiro: "1234567890abcdef", premio: grande.premios[0], premios: grande.premios,
    perfil: "Comercial", data: "16/11/2026", duracaoGiroMs: 4800, voltasMinimas: 6 }, new Date());
  const registro = ctx.__properties.get(ctx.chaveGiroRecente("1234567890abcdef"));
  assert.ok(Buffer.byteLength(registro) < 9000);
  assert.equal(ctx.buscarGiroRecente("1234567890abcdef").premios.length, 50);
});

test("notificação administrativa contém nome, data e prêmio", () => {
  const ctx = backend();
  let enviado;
  ctx.PropertiesService = { getScriptProperties: () => ({ getProperty: () => "equipe@example.com" }) };
  ctx.MailApp = { sendEmail: (...argumentos) => { enviado = argumentos; } };
  ctx.enviarEmailNotificacao({
    idGiro: "1234567890abcdef", nome: "Maria", data: "16/09/2026",
    premio: { nome: "Chocolate", positivo: true }, perfil: "Comercial"
  });
  assert.equal(enviado[0], "equipe@example.com");
  assert.match(enviado[2], /Nome: Maria\nData: 16\/09\/2026\nPrêmio: Chocolate/);
  assert.doesNotMatch(enviado[2], /Comercial|1234567890abcdef|Tipo:|Hora:/);
});

test("e-mail assinado é enviado fora do sorteio e deduplicado", () => {
  const ctx = backend();
  ctx.__properties.set("EMAIL_DESTINATARIO", "equipe@example.com");
  let envios = 0;
  ctx.MailApp = { sendEmail: () => { envios++; } };
  const envelope = ctx.assinarEnvelopeEmail({
    idGiro: "1234567890abcdef", nome: "Maria", data: "16/09/2026",
    premio: { nome: "Chocolate" }
  });
  assert.equal(ctx.enviarEmailGiroAssinado(envelope).duplicado, false);
  assert.equal(ctx.enviarEmailGiroAssinado(envelope).duplicado, true);
  assert.equal(envios, 1);
});

test("o serviço independente não usa a API nem pede permissão de planilhas", () => {
  assert.doesNotMatch(codigo, /SpreadsheetApp|appendRow|insertSheet/);
  const manifesto = JSON.parse(readFileSync(new URL("../google-apps-script/appsscript.json", import.meta.url), "utf8"));
  assert.ok(manifesto.oauthScopes.every((scope) => !scope.includes("spreadsheets")));
});

test("requisição repetida preserva resultado sem criar novo registro", () => {
  const ctx = backend();
  const instante = new Date("2026-09-16T12:00:00Z");
  ctx.LockService = { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) };
  ctx.buscarGiroRecente = () => ({
    idGiro: "1234567890abcdef", premio: config.premios[0],
    perfil: "Comercial", registradoEm: instante
  });
  ctx.Session = { getScriptTimeZone: () => "America/Sao_Paulo" };
  ctx.Utilities.formatDate = () => "16/09/2026";
  ctx.obterConfigAtivo = () => ({ nome: "Comercial", config });
  const resposta = ctx.sortearERegistrarGiro({
    idGiro: "1234567890abcdef", clienteId: "cliente-local", nome: "Maria"
  });
  assert.equal(resposta.duplicado, true);
  assert.equal(resposta.dados.nome, "Maria");
  assert.equal(resposta.dados.premio.id, config.premios[0].id);
  assert.equal(resposta.dados.data, "16/09/2026");
});
