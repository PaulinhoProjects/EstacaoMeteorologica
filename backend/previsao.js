// Previsao do tempo de modelos externos (Open-Meteo, sem chave; dados CC BY 4.0).
// Tudo o que sai daqui e PREVISTO por modelo para as coordenadas configuradas, nao medido
// pela estacao. Guarda a ultima resposta: se a consulta falhar, devolve a anterior marcada.
'use strict';
const calc = require('./calculos');
const { comTentativas } = require('./rede');

const URL_PADRAO = 'https://api.open-meteo.com/v1/forecast';
const VALIDADE_S = 30 * 60;
const ATRASADA_S = 2 * 3600;   // mais velha que isto: a pagina avisa
const HORAS = ['temperature_2m', 'relative_humidity_2m', 'precipitation_probability', 'precipitation', 'weather_code',
  'wind_speed_10m', 'wind_gusts_10m', 'wind_direction_10m', 'is_day', 'pressure_msl'];
const DIAS = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'precipitation_probability_max',
  'wind_speed_10m_max', 'wind_gusts_10m_max', 'wind_direction_10m_dominant', 'sunrise', 'sunset', 'uv_index_max'];

function montarUrl(cfg) {
  const q = new URLSearchParams({
    latitude: cfg.latitude, longitude: cfg.longitude, timezone: 'auto', timeformat: 'unixtime',
    past_days: 7, forecast_days: 16, wind_speed_unit: 'kmh',
    current: 'temperature_2m,weather_code,is_day,cloud_cover,pressure_msl,surface_pressure', hourly: HORAS.join(','), daily: DIAS.join(','),
  });
  if (cfg.previsao_modelo) q.set('models', cfg.previsao_modelo);
  return (cfg.previsao_url || URL_PADRAO) + '?' + q;
}

const r1 = v => calc.arred(v, 1);

// Converte a resposta do Open-Meteo no formato da API (horarios em segundos Unix UTC).
function normalizar(j, agora = Math.floor(Date.now() / 1000)) {
  const h = j.hourly || {}, d = j.daily || {};
  const horas = (h.time || []).map((t, i) => {
    const temp = h.temperature_2m?.[i], umid = h.relative_humidity_2m?.[i], vento = h.wind_speed_10m?.[i];
    const chuva = h.precipitation?.[i], prob = h.precipitation_probability?.[i];
    return {
      t, temp_c: r1(temp), umid_pct: umid ?? null, prob_chuva_pct: prob ?? null, chuva_mm: r1(chuva),
      codigo: h.weather_code?.[i] ?? null, vento_kmh: r1(vento), rajada_kmh: r1(h.wind_gusts_10m?.[i]),
      direcao_graus: h.wind_direction_10m?.[i] ?? null, dia: h.is_day?.[i] === 1, pressao_mar_hpa: r1(h.pressure_msl?.[i]),
    };
  });
  const dias = (d.time || []).map((t, i) => {
    const tmin = d.temperature_2m_min?.[i];
    return {
      t, passado: t + 86400 <= agora, codigo: d.weather_code?.[i] ?? null, tmin_c: r1(tmin), tmax_c: r1(d.temperature_2m_max?.[i]),
      chuva_mm: r1(d.precipitation_sum?.[i]), prob_chuva_pct: d.precipitation_probability_max?.[i] ?? null,
      vento_max_kmh: r1(d.wind_speed_10m_max?.[i]), rajada_max_kmh: r1(d.wind_gusts_10m_max?.[i]),
      direcao_graus: d.wind_direction_10m_dominant?.[i] ?? null,
      nascer: d.sunrise?.[i] ?? null, por: d.sunset?.[i] ?? null, uv_max: r1(d.uv_index_max?.[i]),
      geada: calc.riscoGeada(tmin),
    };
  });
  const c = j.current || {};
  return {
    fonte: 'Open-Meteo', licenca: 'CC BY 4.0', fuso: j.timezone, utc_offset_s: j.utc_offset_seconds ?? 0,
    elevacao_modelo_m: j.elevation ?? null,
    atual: { t: c.time ?? null, temp_c: r1(c.temperature_2m), codigo: c.weather_code ?? null, dia: c.is_day === 1, nuvens_pct: c.cloud_cover ?? null,
      pressao_mar_hpa: r1(c.pressure_msl), pressao_local_hpa: r1(c.surface_pressure) },
    horas, dias,
  };
}

function criar(cfg, buscar = fetch, aoAtualizar = null) {
  const ativa = Number.isFinite(cfg.latitude) && Number.isFinite(cfg.longitude);
  let guardada = null, emCurso = null, falhando = false;
  async function obter() {
    if (!ativa) return null;
    const agora = Math.floor(Date.now() / 1000);
    if (guardada && agora - guardada.obtida < VALIDADE_S) return guardada.dados;
    if (!emCurso) {
      emCurso = (async () => {
        try {
          const r = await comTentativas(buscar, montarUrl(cfg));
          if (!r.ok) throw new Error('Open-Meteo respondeu ' + r.status);
          const dados = { ...normalizar(await r.json(), agora), obtida: new Date(agora * 1000).toISOString() };
          guardada = { obtida: agora, dados };
          if (falhando) console.log(new Date().toISOString(), 'Previsão restabelecida');
          falhando = false;
          if (aoAtualizar) try { aoAtualizar(dados, agora); } catch (e) { console.error(new Date().toISOString(), 'Previsão não gravada:', e.message); }
        } catch (e) {
          if (!falhando) console.error(new Date().toISOString(), 'Previsão indisponível:', e.message);
          falhando = true;
          if (!guardada) throw e;
        } finally { emCurso = null; }
      })();
    }
    // Com uma previsao guardada, devolve ela na hora: a nova chega em segundo plano.
    if (!guardada) await emCurso;
    const desatualizada = agora - guardada.obtida >= ATRASADA_S;
    return desatualizada ? { ...guardada.dados, desatualizada: true } : guardada.dados;
  }
  return { ativa, obter };
}

// Linhas para gravar no banco a partir de uma previsao obtida em 'agora'.
// Horas futuras (ate 72 h) e as 3 ultimas: obtida = inicio da hora atual (uma por hora).
// Horas mais antigas: obtida = alvo, o valor do modelo para a propria hora (gravado uma vez).
function linhasParaGravar(dados, agora) {
  const hora = Math.floor(agora / 3600) * 3600, out = [];
  for (const h of dados.horas) {
    if (h.t > hora + 72 * 3600) continue;
    const obtida = h.t >= hora - 3 * 3600 ? Math.min(hora, h.t) : h.t;
    out.push({ alvo: h.t, obtida, temp_c: h.temp_c, umid_pct: h.umid_pct, prob_chuva_pct: h.prob_chuva_pct, chuva_mm: h.chuva_mm,
      vento_kmh: h.vento_kmh, rajada_kmh: h.rajada_kmh, codigo: h.codigo });
  }
  return out;
}

module.exports = { criar, normalizar, montarUrl, linhasParaGravar };
