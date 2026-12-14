// Uygulama içinde Claude yerine Anthropic API'sini doğrudan kullanan köprü.
(function () {
  var KEYK = 'orkide-api-key', MODK = 'orkide-model';
  function get(k) { try { return localStorage.getItem(k) || ''; } catch (e) { return ''; } }
  function fail(code, msg) { var e = new Error(msg || code); e.code = code; return e; }
  function b64(blob) {
    return new Promise(function (ok, no) {
      var r = new FileReader();
      r.onload = function () { ok(String(r.result).split(',')[1]); };
      r.onerror = no;
      r.readAsDataURL(blob);
    });
  }

  async function sample(input, opts) {
    opts = opts || {};
    var key = get(KEYK);
    if (!key) throw fail('no_key', 'API anahtarı yok');
    var msgs = typeof input === 'string'
      ? [{ role: 'user', content: input }]
      : input.map(function (m) { return { role: m.role, content: m.content }; });
    if (opts.images && opts.images.length) {
      var last = msgs[msgs.length - 1];
      var imgs = await Promise.all(opts.images.map(async function (b) {
        return { type: 'image', source: { type: 'base64', media_type: b.type || 'image/jpeg', data: await b64(b) } };
      }));
      last.content = imgs.concat([{ type: 'text', text: last.content }]);
    }
    var stream = typeof opts.onText === 'function';
    var res;
    try {
      res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({ model: get(MODK) || 'claude-sonnet-5-5', max_tokens: 2048, messages: msgs, stream: stream }),
        signal: opts.signal
      });
    } catch (e) { throw fail('offline', 'İnternet bağlantısı yok'); }
    if (!res.ok) {
      var m = '';
      try { m = (await res.json()).error.message; } catch (e) {}
      var c = res.status === 429 || res.status === 529 ? 'rate_limited'
        : res.status === 401 || res.status === 403 ? 'bad_key' : 'http';
      throw fail(c, m || ('HTTP ' + res.status));
    }
    if (!stream) {
      var j = await res.json();
      return {
        text: (j.content || []).filter(function (x) { return x.type === 'text'; }).map(function (x) { return x.text; }).join(''),
        truncated: j.stop_reason === 'max_tokens'
      };
    }
    var rd = res.body.getReader(), dec = new TextDecoder(), buf = '', text = '', stop = '';
    for (;;) {
      var chunk = await rd.read();
      if (chunk.done) break;
      buf += dec.decode(chunk.value, { stream: true });
      var i;
      while ((i = buf.indexOf('\n')) >= 0) {
        var line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (line.indexOf('data:') !== 0) continue;
        var ev;
        try { ev = JSON.parse(line.slice(5)); } catch (e) { continue; }
        if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta') {
          text += ev.delta.text;
          opts.onText({ text: text, delta: ev.delta.text });
        } else if (ev.type === 'message_delta' && ev.delta) {
          stop = ev.delta.stop_reason || stop;
        } else if (ev.type === 'error') {
          throw fail(ev.error && ev.error.type === 'overloaded_error' ? 'rate_limited' : 'http', ev.error && ev.error.message);
        }
      }
    }
    return { text: text, truncated: stop === 'max_tokens' };
  }

  sample.json = async function (input, opts) {
    var r = await sample(input, opts), t = r.text;
    return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  };
  sample.limits = async function () { return { images: true }; };

  window.claude = { use: async function (n) { return n === 'sample' ? sample : null; } };
})();
