/* AI 채점(선택): 사용자가 설정에 넣은 본인 Gemini API 키로 부른다(개발 규격 3-4장). 단추를 눌렀을 때만 부른다. */

/** 견본 aiGrade 지시문 + segs. */
export function buildPrompt({stem, label, subq, items, req, n, text}) {
  return `너는 산업안전지도사 2차 시험(건설안전) 채점 보조다. 수험생 답을 모범답안 항목과 하나씩 대조한다.
판정 기준
- hit: 그 항목의 핵심 내용이 답에 있다. 표현이 달라도 뜻, 수치, 조건이 같으면 hit.
- part: 일부만 있거나 수치, 단위, 이상·이하·초과·미만 같은 조건이 틀렸다.
- miss: 답에 없다.
수치와 단위는 엄격하게 본다. 이 문제는 ${req}개를 쓰면 된다${n ? '(다른 정답 항목도 정답으로 인정)' : ''}.

[문제]
${stem}${subq ? '\n' + (label || '') + ' ' + subq : ''}

[모범답안 항목]
${items.map(it => it.id + ' | ' + it.t).join('\n')}

[수험생 답]
${text.slice(0, 4000)}

JSON 하나로만 답한다. 모범답안 항목 id를 빠짐없이 넣는다.
segs는 수험생 답을 앞에서부터 빠짐없이 나눈 조각이다. 조각의 t를 차례로 이어 붙이면 수험생 답과 글자 하나까지 같아야 한다. s는 ok(모범답안과 맞는 말), wrong(틀린 수치·단위·조건이나 정답에 없는 틀린 말), extra(맞고 틀림과 상관없는 말) 중 하나다.
{"items":[{"id":"항목 id","s":"hit|part|miss","why":"part나 miss일 때 빠졌거나 틀린 점 20자 이내, hit이면 빈 문자열"}],"wrong":["모범답안과 다르거나 틀린 내용, 각 30자 이내, 없으면 빈 배열"],"comment":"총평 한 문장","segs":[{"t":"수험생 답 조각","s":"ok|wrong|extra"}]}`;
}

function parseJson(t) {
  try { return JSON.parse(t); } catch (e) {}
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) {} }
  throw {code: 'bad_json'};
}

/** Gemini generateContent 호출. 실패하면 {code} 를 던진다. */
export async function gradeAi({key, model, prompt, timeoutMs = 45000}) {
  if (!key) throw {code: 'no_key'};
  if (!navigator.onLine) throw {code: 'offline'};
  const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
      method: 'POST', signal: ctl.signal,
      headers: {'Content-Type': 'application/json', 'x-goog-api-key': key},
      // Gemini 3 이후: temperature는 기본값을 두라고 권함(빼기). 채점은 생각 단계를 낮춰 빠르게(thinkingLevel low). 2.x 모델에는 보내지 않는다.
      body: JSON.stringify({contents: [{role: 'user', parts: [{text: prompt}]}], generationConfig: Object.assign({responseMimeType: 'application/json'}, +(/^gemini-(\d+)/.exec(model)?.[1] || 0) >= 3 ? {thinkingConfig: {thinkingLevel: 'low'}} : {})})
    });
    if (!res.ok) throw {code: res.status === 429 ? 'rate' : (res.status === 400 || res.status === 401 || res.status === 403) ? 'key' : res.status === 404 ? 'model' : 'http', status: res.status};
    const j = await res.json();
    const t = (j?.candidates?.[0]?.content?.parts || []).map(p => p.text || '').join('');
    if (!t) throw {code: 'empty'};
    return parseJson(t);
  } catch (e) {
    if (e?.name === 'AbortError') throw {code: 'timeout'};
    if (e?.code) throw e;
    throw {code: 'network'};
  } finally { clearTimeout(tm); }
}

export const aiErrText = code => ({
  no_key: 'AI 채점은 설정에 Gemini API 키를 넣으면 켜져요.', offline: 'AI 채점을 지금 쓸 수 없어요(오프라인). 항목을 직접 체크해 주세요.',
  rate: 'AI 채점을 지금 쓸 수 없어요(사용 한도). 잠시 뒤에 다시 누르거나, 하루 한도를 다 썼으면 내일 다시 써 주세요.', key: 'AI 채점을 지금 쓸 수 없어요(키를 확인해 주세요).',
  model: 'AI 채점을 지금 쓸 수 없어요(설정의 모델 이름을 확인해 주세요).', timeout: 'AI 채점을 지금 쓸 수 없어요(응답이 늦어요).'
}[code] || 'AI 채점을 지금 쓸 수 없어요. 항목을 직접 체크해 주세요.');
