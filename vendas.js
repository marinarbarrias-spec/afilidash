// ═══════════════════════════════════════════════════════════════════════════
// AfiliDash — aba VENDAS (redirecionador na VPS + pixel + campanhas de Vendas no Meta)
//  • Fala com a VPS (links /r/, cliques, vendas enviadas ao pixel)
//  • Fala com o Meta (criar campanha de Vendas, pausar/ativar, orçamento, duplicar p/ reteste)
// A chave da VPS fica SÓ neste navegador (localStorage), não vai para o servidor.
// ═══════════════════════════════════════════════════════════════════════════
(function () {
  const GV = 'https://graph.facebook.com/v24.0';
  const RE_SLUG = /^[a-z0-9]{6,100}$/;
  const PADRAO = { url: '', token: '', contaMetaId: '', datasetId: '', pageId: '', pageNome: '', igId: '', igNome: '', orcamento: 20, publicos: [] };
  let VCFG = Object.assign({}, PADRAO, (typeof carregar === 'function' ? carregar('cfg_vendas', {}) : {}) || {});
  let LINHAS = [];          // campanhas montadas (VPS + Meta)
  let CACHE_ADSETS = {};    // campaignId -> adset
  let DUPLICANDO = null;    // dados da campanha original ao duplicar

  // ───────────────────────────── utilidades
  const $ = (id) => document.getElementById(id);
  const e = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const brl = (v) => 'R$ ' + Number(v || 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const avisar = (m, t) => (typeof toast === 'function' ? toast(m, t) : alert(m));
  function salvarCfg() {
    if (typeof salvar === 'function') salvar('cfg_vendas', VCFG, false); // false = não manda ao servidor
    else localStorage.setItem('ad_cfg_vendas', JSON.stringify(VCFG));
  }
  function contaMeta() {
    const lista = (typeof CFG_META !== 'undefined' ? CFG_META : []) || [];
    const c = lista.find((x) => x.id === VCFG.contaMetaId) || lista.find((x) => x.ativo && x.token && x.accountId);
    if (!c || !c.token || !c.accountId) throw new Error('Configure a conta do Meta (Configuração → Meta Ads) e escolha ela em Vendas → Configurar.');
    return { token: c.token, act: String(c.accountId).startsWith('act_') ? c.accountId : 'act_' + c.accountId, nome: c.nome };
  }

  // ───────────────────────────── VPS
  async function vps(caminho, opt = {}) {
    if (!VCFG.url || !VCFG.token) throw new Error('Preencha o endereço e a chave da VPS em Vendas → Configurar.');
    const base = VCFG.url.replace(/\/+$/, '');
    const r = await fetch(base + caminho, {
      method: opt.method || 'GET',
      headers: Object.assign({ authorization: 'Bearer ' + VCFG.token }, opt.body ? { 'content-type': 'application/json' } : {}),
      body: opt.body ? JSON.stringify(opt.body) : undefined,
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error('VPS: ' + (j.erro || 'HTTP ' + r.status));
    return j;
  }

  // ───────────────────────────── Meta
  async function gGet(caminho, params = {}) {
    const { token } = contaMeta();
    const u = new URL(GV + '/' + caminho.replace(/^\//, ''));
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    u.searchParams.set('access_token', token);
    const r = await fetch(u);
    const j = await r.json().catch(() => ({}));
    if (j.error) throw new Error('Meta: ' + (j.error.error_user_msg || j.error.message));
    return j;
  }
  async function gTodos(caminho, params = {}) {
    let j = await gGet(caminho, Object.assign({ limit: '500' }, params));
    const out = [...(j.data || [])];
    for (let i = 0; i < 20 && j.paging && j.paging.next; i++) {
      const r = await fetch(j.paging.next); j = await r.json();
      if (j.error) throw new Error('Meta: ' + j.error.message);
      out.push(...(j.data || []));
    }
    return out;
  }
  async function gPost(caminho, params = {}, validar = false) {
    const { token } = contaMeta();
    const f = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) f.set(k, typeof v === 'string' ? v : JSON.stringify(v));
    if (validar) f.set('execution_options', JSON.stringify(['validate_only']));
    f.set('access_token', token);
    const r = await fetch(GV + '/' + caminho.replace(/^\//, ''), { method: 'POST', body: f });
    const j = await r.json().catch(() => ({}));
    if (j.error) throw new Error('Meta: ' + (j.error.error_user_title ? j.error.error_user_title + ' — ' : '') + (j.error.error_user_msg || j.error.message));
    return j;
  }
  async function gDelete(id) {
    const { token } = contaMeta();
    await fetch(GV + '/' + id + '?access_token=' + encodeURIComponent(token), { method: 'DELETE' }).catch(() => {});
  }

  // ───────────────────────────── página
  function montarPagina() {
    const pg = $('page-vendas');
    if (!pg || pg.dataset.montada) return;
    pg.dataset.montada = '1';
    pg.innerHTML = `
<style>
#page-vendas .vd-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:10px;padding:14px 16px}
#page-vendas label{display:block;font-size:11px;color:var(--muted);margin:0 0 3px;font-weight:600}
#page-vendas input,#page-vendas select{width:100%;padding:7px 9px;border:1px solid var(--border);border-radius:var(--r);background:var(--bg);color:var(--text);font-family:var(--font);font-size:13px;box-sizing:border-box}
#page-vendas .vd-acoes{display:flex;gap:6px;flex-wrap:wrap;padding:0 16px 14px}
#page-vendas td{padding:7px 8px;border-bottom:1px solid var(--border);text-align:right;white-space:nowrap}
#page-vendas td:first-child{text-align:left}
#page-vendas .vd-mini{font-size:11px;padding:3px 8px}
#page-vendas .vd-ok{color:#16a34a}#page-vendas .vd-err{color:#dc2626}#page-vendas .vd-muted{color:var(--muted);font-size:11px}
#page-vendas .vd-log{font-family:var(--mono,monospace);font-size:12px;background:var(--bg3);border-radius:var(--r);padding:10px;margin:0 16px 14px;white-space:pre-wrap;max-height:260px;overflow:auto;display:none}
#page-vendas .vd-posts{display:grid;grid-template-columns:repeat(auto-fill,minmax(96px,1fr));gap:8px;padding:0 16px 14px}
#page-vendas .vd-post{border:2px solid transparent;border-radius:8px;cursor:pointer;overflow:hidden;background:var(--bg3);font-size:10px;color:var(--muted)}
#page-vendas .vd-post img{width:100%;aspect-ratio:9/16;object-fit:cover;display:block}
#page-vendas .vd-post.sel{border-color:#2563eb}
#page-vendas .vd-tag{font-size:10px;padding:2px 7px;border-radius:10px;font-weight:600}
#page-vendas .vd-on{background:#dcfce7;color:#166534}#page-vendas .vd-off{background:#f1f5f9;color:#64748b}
</style>

<div class="section">
  <div class="section-head" style="cursor:pointer" onclick="vdToggle('vd-cfg')">
    <div class="section-title">⚙️ Configurar Vendas</div>
    <span class="section-sub" id="vd-cfg-resumo"></span>
  </div>
  <div id="vd-cfg" style="display:none">
    <div class="vd-grid">
      <div><label>Endereço da VPS</label><input id="vd-url" placeholder="https://comprinhasdemigas.com.br"></div>
      <div><label>Chave da VPS (aparece no fim da instalação)</label><input id="vd-token" type="password" placeholder="cole aqui"></div>
      <div><label>Conta de anúncio (Meta)</label><select id="vd-conta"></select></div>
      <div><label>ID do conjunto de dados (pixel de Vendas)</label><input id="vd-dataset" placeholder="ex.: 1234567890"></div>
      <div><label>Página do Facebook</label><select id="vd-page"><option value="">— clique em Buscar páginas —</option></select></div>
      <div><label>Instagram</label><input id="vd-ig" disabled placeholder="vem junto com a página"></div>
      <div><label>Orçamento diário padrão (R$)</label><input id="vd-orc" type="number" min="1" step="1"></div>
    </div>
    <div class="vd-acoes">
      <button class="act-btn" onclick="vdSalvarCfg()">💾 Salvar</button>
      <button class="act-btn" onclick="vdBuscarPaginas()">📄 Buscar páginas</button>
      <button class="act-btn" onclick="vdTestarVps()">🖥️ Testar VPS</button>
      <button class="act-btn" onclick="vdConferirPermissoes()">🔑 Conferir permissões do token</button>
    </div>
    <div class="vd-log" id="vd-cfg-log"></div>
  </div>
</div>

<div class="section">
  <div class="section-head">
    <div class="section-title">🎯 Links de Vendas (redirecionador)</div>
    <span class="section-sub">gasto, comissão, ROAS, pausar e orçamento ficam no Dashboard → filtro Vendas</span>
    <button class="act-btn" onclick="vdAbrirNova()">＋ Nova campanha de Vendas</button>
    <button class="act-btn" onclick="vdCarregar()">↻ Atualizar</button>
  </div>
  <div class="tbl-wrap" style="max-height:none">
    <table><thead><tr>
      <th>Campanha</th><th>Status</th><th>Cliques anúncio 7d</th><th>Vendas enviadas ao pixel 7d</th><th style="text-align:left">Ações</th>
    </tr></thead><tbody id="vd-body"><tr><td colspan="5" class="empty">Abra a aba para carregar.</td></tr></tbody></table>
  </div>
</div>

<div class="section" id="vd-nova" style="display:none">
  <div class="section-head">
    <div class="section-title" id="vd-nova-titulo">＋ Nova campanha de Vendas</div>
    <button class="act-btn" onclick="vdFecharNova()">✕ Fechar</button>
  </div>
  <div class="vd-grid">
    <div><label>Nome (= nome da campanha = sub_id). Só minúsculas e números.</label><input id="vd-n-slug" placeholder="vbolsabaguete1" autocapitalize="none"></div>
    <div style="grid-column:span 2"><label>Link do produto na Shopee</label><input id="vd-n-prod" placeholder="https://s.shopee.com.br/... ou https://shopee.com.br/..."></div>
    <div><label>Orçamento diário (R$)</label><input id="vd-n-orc" type="number" min="1" step="1"></div>
    <div><label>Público</label><select id="vd-n-pub"></select></div>
    <div id="vd-n-pub-manual" style="grid-column:1/-1;display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px">
      <div><label>Idade mínima</label><input id="vd-n-imin" type="number" value="18" min="13" max="65"></div>
      <div><label>Idade máxima</label><input id="vd-n-imax" type="number" value="65" min="13" max="65"></div>
      <div><label>Gênero</label><select id="vd-n-gen"><option value="">Todos</option><option value="2">Mulheres</option><option value="1">Homens</option></select></div>
      <div><label>Localização</label><input value="Brasil" disabled></div>
    </div>
    <div><label>Início</label><input id="vd-n-ini" type="datetime-local"></div>
    <div><label>Ao criar</label><select id="vd-n-status"><option value="PAUSED">Deixar pausada (eu ligo depois)</option><option value="ACTIVE">Já ligar no horário de início</option></select></div>
  </div>
  <div class="vd-acoes" style="align-items:center">
    <button class="act-btn" onclick="vdCarregarPosts()">📸 Carregar posts do Instagram</button>
    <span class="vd-muted" id="vd-n-post-info">Nenhum post escolhido.</span>
  </div>
  <div id="vd-posts-busca-box" style="display:none;gap:6px;align-items:center;padding:0 16px 10px;flex-wrap:wrap">
    <input id="vd-post-busca" placeholder="Buscar pela legenda ou colar o link do Reel" style="flex:1;min-width:220px" oninput="vdFiltrarPosts()" onkeydown="if(event.key==='Enter')vdBuscarTodos()">
    <button class="act-btn" onclick="vdBuscarTodos()">🔎 Buscar em todos os posts</button>
    <span class="vd-muted" id="vd-posts-cont"></span>
  </div>
  <div class="vd-posts" id="vd-posts"></div>
  <div style="padding:0 16px 12px"><button class="act-btn" id="vd-posts-mais" style="display:none" onclick="vdMaisPosts()">⬇ Carregar mais posts</button></div>
  <div class="vd-acoes" style="align-items:center">
    <label style="display:flex;gap:6px;align-items:center;margin:0;font-weight:500;font-size:12px;color:var(--text)"><input type="checkbox" id="vd-n-estoque" style="width:auto"> Abri a página do produto e ele <b>está à venda</b> (não esgotado / não "não listado")</label>
    <a class="act-btn" id="vd-n-abrir" target="_blank" rel="noopener" onclick="return vdAbrirProduto(this)">🔗 Abrir produto</a>
  </div>
  <div class="vd-acoes">
    <button class="act-btn" onclick="vdCriar(true)">🧪 Validar (não cria nada)</button>
    <button class="act-btn" style="border-color:#2563eb;color:#2563eb" onclick="vdCriar(false)">🚀 Criar campanha</button>
  </div>
  <div class="vd-log" id="vd-n-log"></div>
</div>`;
    preencherCfg();
  }

  // ───────────────────────────── configuração
  function preencherCfg() {
    $('vd-url').value = VCFG.url || '';
    $('vd-token').value = VCFG.token || '';
    $('vd-dataset').value = VCFG.datasetId || '';
    $('vd-orc').value = VCFG.orcamento || 20;
    const contas = (typeof CFG_META !== 'undefined' ? CFG_META : []).filter((c) => c.accountId);
    $('vd-conta').innerHTML = contas.length
      ? contas.map((c) => `<option value="${e(c.id)}" ${c.id === VCFG.contaMetaId ? 'selected' : ''}>${e(c.nome || c.accountId)}</option>`).join('')
      : '<option value="">— cadastre em Configuração → Meta Ads —</option>';
    if (VCFG.pageId) $('vd-page').innerHTML = `<option value="${e(VCFG.pageId)}" data-ig="${e(VCFG.igId)}" data-ign="${e(VCFG.igNome)}">${e(VCFG.pageNome || VCFG.pageId)}</option>`;
    $('vd-ig').value = VCFG.igNome ? '@' + VCFG.igNome : VCFG.igId || '';
    $('vd-page').onchange = () => { const o = $('vd-page').selectedOptions[0]; $('vd-ig').value = o && o.dataset.ign ? '@' + o.dataset.ign : (o && o.dataset.ig) || 'sem Instagram ligado'; };
    resumoCfg();
  }
  function resumoCfg() {
    const falta = [];
    if (!VCFG.url || !VCFG.token) falta.push('VPS');
    if (!VCFG.datasetId) falta.push('pixel');
    if (!VCFG.pageId || !VCFG.igId) falta.push('página/Instagram');
    $('vd-cfg-resumo').innerHTML = falta.length ? `<span class="vd-err">falta: ${falta.join(', ')}</span>` : '<span class="vd-ok">tudo configurado</span>';
    if (falta.length) $('vd-cfg').style.display = '';
  }
  window.vdToggle = (id) => { const el = $(id); el.style.display = el.style.display === 'none' ? '' : 'none'; };
  window.vdSalvarCfg = () => {
    const o = $('vd-page').selectedOptions[0];
    VCFG.url = $('vd-url').value.trim().replace(/\/+$/, '');
    if (VCFG.url && !/^https?:\/\//.test(VCFG.url)) VCFG.url = 'https://' + VCFG.url;
    VCFG.token = $('vd-token').value.trim();
    VCFG.contaMetaId = $('vd-conta').value;
    VCFG.datasetId = $('vd-dataset').value.trim();
    VCFG.orcamento = Number($('vd-orc').value) || 20;
    if (o && o.value) { VCFG.pageId = o.value; VCFG.pageNome = o.textContent; VCFG.igId = o.dataset.ig || ''; VCFG.igNome = o.dataset.ign || ''; }
    salvarCfg(); resumoCfg(); avisar('Configuração de Vendas salva', 'ok');
  };
  function logEm(id, linha, limpar) {
    const el = $(id); el.style.display = 'block';
    if (limpar) el.textContent = '';
    el.textContent += linha + '\n'; el.scrollTop = el.scrollHeight;
  }
  window.vdBuscarPaginas = async () => {
    logEm('vd-cfg-log', 'Buscando páginas…', true);
    try {
      VCFG.contaMetaId = $('vd-conta').value;
      const pags = await gTodos('me/accounts', { fields: 'id,name,instagram_business_account{id,username}' });
      if (!pags.length) throw new Error('Nenhuma página encontrada para esse token (falta a permissão pages_show_list?).');
      $('vd-page').innerHTML = pags.map((p) => {
        const ig = p.instagram_business_account || {};
        const sel = p.id === VCFG.pageId || (!VCFG.pageId && /comprinhas/i.test((ig.username || '') + p.name));
        return `<option value="${e(p.id)}" data-ig="${e(ig.id || '')}" data-ign="${e(ig.username || '')}" ${sel ? 'selected' : ''}>${e(p.name)}${ig.username ? ' — @' + e(ig.username) : ' (sem Instagram)'}</option>`;
      }).join('');
      $('vd-page').onchange();
      logEm('vd-cfg-log', `✓ ${pags.length} página(s). Escolha a do Comprinhas da Marina e clique em Salvar.`);
    } catch (err) { logEm('vd-cfg-log', '✗ ' + err.message); }
  };
  window.vdTestarVps = async () => {
    VCFG.url = $('vd-url').value.trim().replace(/\/+$/, ''); VCFG.token = $('vd-token').value.trim();
    if (VCFG.url && !/^https?:\/\//.test(VCFG.url)) VCFG.url = 'https://' + VCFG.url;
    logEm('vd-cfg-log', 'Testando a VPS…', true);
    try {
      const d = await vps('/api/diagnostico');
      logEm('vd-cfg-log', `✓ VPS respondeu · modo de envio: ${d.modo_envio} · ${d.banco.links} link(s), ${d.banco.cliques} clique(s), ${d.banco.vendas_enviadas} venda(s) enviada(s)`);
      const faltando = Object.entries(d.configuracao || {}).filter(([, v]) => /FALTANDO/.test(v)).map(([k]) => k);
      if (faltando.length) logEm('vd-cfg-log', '⚠ Na VPS ainda falta: ' + faltando.join(', '));
    } catch (err) { logEm('vd-cfg-log', '✗ ' + err.message + (/Failed to fetch/i.test(err.message) ? ' (endereço errado, VPS desligada ou HTTPS ainda não ativo)' : '')); }
  };
  window.vdConferirPermissoes = async () => {
    VCFG.contaMetaId = $('vd-conta').value;
    logEm('vd-cfg-log', 'Conferindo o token do Meta…', true);
    try {
      const p = await gGet('me/permissions');
      const tem = new Set((p.data || []).filter((x) => x.status === 'granted').map((x) => x.permission));
      const precisa = { ads_management: 'criar e editar campanhas', ads_read: 'ler gasto', pages_show_list: 'listar suas páginas', pages_read_engagement: 'usar posts da página', instagram_basic: 'listar posts do Instagram', business_management: 'acessar ativos do Gerenciador de Negócios' };
      let ok = true;
      for (const [perm, para] of Object.entries(precisa)) {
        const t = tem.has(perm); if (!t && perm !== 'business_management') ok = false;
        logEm('vd-cfg-log', `${t ? '✓' : '✗'} ${perm} — ${para}${!t && perm === 'business_management' ? ' (opcional)' : ''}`);
      }
      logEm('vd-cfg-log', ok ? '\nTudo certo: dá para criar e editar campanhas por aqui.' : '\nFaltam permissões. Gere o token de novo no app AFFILIDash marcando as que estão com ✗ e cole em Configuração → Meta Ads.');
    } catch (err) { logEm('vd-cfg-log', '✗ ' + err.message); }
  };

  // ───────────────────────────── lista de campanhas
  window.vdCarregar = async () => {
    const body = $('vd-body');
    body.innerHTML = '<tr><td colspan="5" class="empty">⏳ Carregando…</td></tr>';
    try {
      const [links, resumo] = await Promise.all([vps('/api/links'), vps('/api/resumo?dias=7')]);
      const slugs = links.map((l) => l.slug);
      const vendas7 = {}, cliq7 = {};
      for (const v of resumo.vendas || []) { const x = (vendas7[v.slug] = vendas7[v.slug] || { n: 0, c: 0 }); x.n += v.vendas_enviadas; x.c += v.comissao_enviada; }
      for (const c of resumo.cliques || []) cliq7[c.slug] = (cliq7[c.slug] || 0) + c.cliques_anuncio;
      let camps = [], adsets = [], ins = [];
      let erroMeta = '';
      if (slugs.length) {
        try {
          const { act } = contaMeta();
          // A API não aceita filtrar 'name' com IN: busca as campanhas de Vendas e filtra aqui pelo nome exato.
          const setSlugs = new Set(slugs);
          const todas = await gTodos(act + '/campaigns', { fields: 'id,name,status,effective_status,objective', filtering: [{ field: 'objective', operator: 'IN', value: ['OUTCOME_SALES'] }] });
          camps = todas.filter((c) => setSlugs.has(String(c.name || '').trim()));
          if (camps.length) {
            adsets = await gTodos(act + '/adsets', { fields: 'id,name,campaign_id,daily_budget,status,targeting', filtering: [{ field: 'campaign.id', operator: 'IN', value: camps.map((c) => c.id) }] });
            ins = await gTodos(act + '/insights', { level: 'campaign', fields: 'campaign_id,spend', date_preset: 'last_7d', filtering: [{ field: 'campaign.id', operator: 'IN', value: camps.map((c) => c.id) }] });
          }
        } catch (err) { erroMeta = err.message; }
      }
      CACHE_ADSETS = {};
      for (const a of adsets) if (!CACHE_ADSETS[a.campaign_id]) CACHE_ADSETS[a.campaign_id] = a;
      const gasto = {}; for (const i of ins) gasto[i.campaign_id] = Number(i.spend) || 0;
      LINHAS = links.map((l) => {
        const c = camps.find((x) => x.name === l.slug);
        const a = c ? CACHE_ADSETS[c.id] : null;
        const g = c ? gasto[c.id] || 0 : 0;
        const v = vendas7[l.slug] || { n: 0, c: 0 };
        return { link: l, camp: c, adset: a, gasto: g, vendas: v.n, comissao: v.c, cliques: cliq7[l.slug] || 0 };
      });
      render(erroMeta);
    } catch (err) {
      body.innerHTML = `<tr><td colspan="5" class="empty vd-err">${e(err.message)}</td></tr>`;
    }
  };
  function render(erroMeta) {
    const body = $('vd-body');
    if (!LINHAS.length) { body.innerHTML = '<tr><td colspan="5" class="empty">Nenhuma campanha de Vendas ainda. Clique em “＋ Nova campanha de Vendas”.</td></tr>'; return; }
    body.innerHTML = (erroMeta ? `<tr><td colspan="5" class="vd-err" style="text-align:left">Meta: ${e(erroMeta)}</td></tr>` : '') + LINHAS.map((r, i) => {
      const st = r.camp ? (r.camp.effective_status || r.camp.status) : null;
      const ativo = r.camp && r.camp.status === 'ACTIVE';
      const orc = r.adset && r.adset.daily_budget ? Number(r.adset.daily_budget) / 100 : null;
      return `<tr>
        <td><b>${e(r.link.slug)}</b>${r.link.rotulo ? '<div class="vd-muted">' + e(r.link.rotulo) + '</div>' : ''}${!r.link.ativo ? '<div class="vd-err" style="font-size:11px">link desativado</div>' : ''}</td>
        <td>${st ? `<span class="vd-tag ${ativo ? 'vd-on' : 'vd-off'}">${e(st)}</span>` : '<span class="vd-muted">sem campanha</span>'}</td>
        <td>${r.cliques}</td><td>${r.vendas}</td>
        <td style="text-align:left">
          ${r.camp ? `<button class="act-btn vd-mini" onclick="vdDuplicar(${i})">⧉ Duplicar p/ reteste</button>` : ''}
          <button class="act-btn vd-mini" onclick="vdTrocarProduto(${i})">🔁 Produto</button>
          <button class="act-btn vd-mini" onclick="vdCopiar(${i})">🔗 Link</button>
        </td></tr>`;
    }).join('');
  }

  // ───────────────────────────── ações
  window.vdStatus = async (i) => {
    const r = LINHAS[i]; const novo = r.camp.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    if (!confirm((novo === 'PAUSED' ? 'Pausar' : 'Ativar') + ' a campanha ' + r.link.slug + '?')) return;
    try {
      await gPost(r.camp.id, { status: novo });
      if (novo === 'ACTIVE' && r.adset && r.adset.status !== 'ACTIVE') await gPost(r.adset.id, { status: 'ACTIVE' });
      avisar((novo === 'PAUSED' ? 'Pausada: ' : 'Ativada: ') + r.link.slug, 'ok');
      if (novo === 'PAUSED') avisar('O link continua ligado: quem salvou o post ainda consegue comprar.', 'info');
      vdCarregar();
    } catch (err) { alert(err.message); }
  };
  window.vdOrcamento = async (i) => {
    const r = LINHAS[i]; const atual = Number(r.adset.daily_budget) / 100;
    const v = prompt(`Orçamento diário de ${r.link.slug} (hoje ${brl(atual)}). Novo valor em R$:`, String(atual));
    if (v == null) return;
    const novo = Number(String(v).replace(',', '.'));
    if (!(novo >= 1)) return alert('Valor inválido.');
    const aumento = atual > 0 ? (novo - atual) / atual : 0;
    if (aumento > 0.2001) {
      const max = Math.floor(atual * 1.2 * 100) / 100;
      if (!confirm(`Isso é +${Math.round(aumento * 100)}% de uma vez. Sua regra é subir no máximo 20% (até ${brl(max)}), porque mais que isso pode voltar a campanha para o aprendizado.\n\nOK = aplicar ${brl(novo)} mesmo assim\nCancelar = não mudar`)) return;
    }
    try { await gPost(r.adset.id, { daily_budget: String(Math.round(novo * 100)) }); avisar('Orçamento de ' + r.link.slug + ': ' + brl(novo), 'ok'); vdCarregar(); }
    catch (err) { alert(err.message); }
  };
  window.vdTrocarProduto = async (i) => {
    const r = LINHAS[i];
    const p = prompt(`Novo link do produto para ${r.link.slug}.\nO link do anúncio continua o mesmo e nada volta para revisão no Meta.\n\nProduto atual: ${r.link.produto}`);
    if (!p) return;
    try { const j = await vps('/api/links/' + r.link.slug + '/destino', { method: 'POST', body: { produto: p } }); avisar('Produto trocado: ' + j.produto, 'ok'); vdCarregar(); }
    catch (err) { alert(err.message); }
  };
  window.vdCopiar = (i) => {
    const t = LINHAS[i].link.link_do_anuncio;
    (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => avisar('Link copiado: ' + t, 'ok'), () => prompt('Copie:', t));
  };

  // ───────────────────────────── nova campanha / duplicar
  let POST_SEL = null;
  function inicioPadrao() {
    const d = new Date(Date.now() + 15 * 60000);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  }
  async function carregarPublicos(sel) {
    const s = $('vd-n-pub');
    s.innerHTML = '<option value="">Configurar aqui (idade, gênero, Brasil)</option>' + (DUPLICANDO ? '<option value="__copia" selected>Mesmo público da campanha original</option>' : '');
    try {
      const { act } = contaMeta();
      const lista = await gTodos(act + '/saved_audiences', { fields: 'id,name' });
      s.innerHTML += lista.map((a) => `<option value="${e(a.id)}" ${a.id === sel ? 'selected' : ''}>Público salvo: ${e(a.name)}</option>`).join('');
    } catch { /* sem públicos salvos */ }
    s.onchange = () => { $('vd-n-pub-manual').style.display = s.value ? 'none' : 'grid'; };
    s.onchange();
  }
  window.vdAbrirNova = (dup) => {
    DUPLICANDO = dup || null; POST_SEL = dup ? dup.post : null;
    $('vd-nova').style.display = '';
    $('vd-nova-titulo').textContent = dup ? '⧉ Duplicar para reteste: ' + dup.origem : '＋ Nova campanha de Vendas';
    $('vd-n-slug').value = dup ? dup.slugNovo : '';
    $('vd-n-prod').value = dup ? dup.produto : '';
    $('vd-n-orc').value = dup ? dup.orcamento : VCFG.orcamento || 20;
    $('vd-n-ini').value = inicioPadrao();
    $('vd-n-estoque').checked = false;
    $('vd-posts').innerHTML = '';
    $('vd-n-post-info').textContent = POST_SEL ? 'Post da campanha original: ' + POST_SEL : 'Nenhum post escolhido.';
    $('vd-n-log').style.display = 'none';
    carregarPublicos();
    $('vd-nova').scrollIntoView({ behavior: 'smooth' });
  };
  window.vdFecharNova = () => { $('vd-nova').style.display = 'none'; DUPLICANDO = null; };
  window.vdAbrirProduto = (a) => {
    const p = $('vd-n-prod').value.trim();
    if (!p) { alert('Cole o link do produto primeiro.'); return false; }
    a.href = /^https?:\/\//.test(p) ? p : 'https://' + p; return true;
  };
  let POSTS = [], POSTS_NEXT = null;
  const CAMPOS_POST = 'id,caption,media_type,media_product_type,thumbnail_url,media_url,permalink,timestamp';
  function postHtml(m) {
    const img = m.thumbnail_url || m.media_url || '';
    const data = (m.timestamp || '').slice(0, 10).split('-').reverse().join('/');
    return `<div class="vd-post ${m.id === POST_SEL ? 'sel' : ''}" data-id="${e(m.id)}" title="${e((m.caption || '').slice(0, 200))}" onclick="vdEscolherPost(this)">
      ${img ? `<img src="${e(img)}" loading="lazy" alt="">` : '<div style="aspect-ratio:9/16"></div>'}
      <div style="padding:3px 5px">${e(data)} · ${e(m.media_product_type || m.media_type || '')}</div></div>`;
  }
  function termoBusca() { return String(($('vd-post-busca') || {}).value || '').trim(); }
  function combina(m, t) {
    if (!t) return true;
    const sc = t.match(/instagram\.com\/(?:[^/]+\/)?(?:reel|reels|p|tv)\/([A-Za-z0-9_-]+)/i);
    if (sc) return String(m.permalink || '').includes('/' + sc[1]);
    const norm = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return norm(t).split(/\s+/).every((w) => norm(m.caption).includes(w));
  }
  function desenharPosts() {
    const t = termoBusca();
    const lista = POSTS.filter((m) => combina(m, t));
    $('vd-posts').innerHTML = lista.map(postHtml).join('') || `<div class="vd-muted">${t ? 'Nenhum post com essa busca entre os ' + POSTS.length + ' carregados. Clique em "Buscar em todos os posts".' : 'Nenhum post encontrado.'}</div>`;
    $('vd-posts-mais').style.display = POSTS_NEXT ? '' : 'none';
    $('vd-posts-busca-box').style.display = 'flex';
    $('vd-posts-cont').textContent = `${POSTS.length} posts carregados${POSTS_NEXT ? '' : ' (todos)'}`;
  }
  async function proximaPagina() {
    const r = await fetch(POSTS_NEXT); const j = await r.json();
    if (j.error) throw new Error(j.error.message);
    POSTS = POSTS.concat(j.data || []); POSTS_NEXT = j.paging && j.paging.next ? j.paging.next : null;
  }
  window.vdCarregarPosts = async () => {
    const box = $('vd-posts');
    box.innerHTML = '<div class="vd-muted">⏳ Carregando posts…</div>';
    try {
      if (!VCFG.igId) throw new Error('Escolha a página/Instagram em Configurar Vendas.');
      const j = await gGet(VCFG.igId + '/media', { fields: CAMPOS_POST, limit: '50' });
      POSTS = j.data || []; POSTS_NEXT = j.paging && j.paging.next ? j.paging.next : null;
      desenharPosts();
    } catch (err) { box.innerHTML = `<div class="vd-err">${e(err.message)}</div>`; }
  };
  window.vdMaisPosts = async () => {
    if (!POSTS_NEXT) return;
    const b = $('vd-posts-mais'); b.disabled = true; b.textContent = '⏳ Carregando…';
    try { await proximaPagina(); desenharPosts(); }
    catch (err) { avisar('Não consegui carregar mais posts: ' + err.message, 'warn'); }
    finally { b.disabled = false; b.textContent = '⬇ Carregar mais posts'; }
  };
  window.vdFiltrarPosts = () => { if (POSTS.length) desenharPosts(); };
  window.vdBuscarTodos = async () => {
    if (!POSTS.length) await window.vdCarregarPosts();
    const t = termoBusca();
    $('vd-posts-cont').textContent = '⏳ Procurando…';
    try {
      for (let i = 0; i < 40 && POSTS_NEXT && !(t && POSTS.some((m) => combina(m, t))); i++) { await proximaPagina(); $('vd-posts-cont').textContent = `⏳ Procurando… ${POSTS.length} posts lidos`; }
      if (!t) while (POSTS_NEXT) await proximaPagina();
    } catch (err) { avisar('Erro ao buscar posts: ' + err.message, 'warn'); }
    desenharPosts();
  };
  window.vdEscolherPost = (el) => {
    document.querySelectorAll('#vd-posts .vd-post').forEach((x) => x.classList.remove('sel'));
    el.classList.add('sel'); POST_SEL = el.dataset.id;
    $('vd-n-post-info').textContent = 'Post escolhido: ' + POST_SEL;
  };
  // usados pelo Dashboard (dash-extra.js)
  window.vdSlugsVps = async () => (await vps('/api/links')).map((l) => l.slug);
  window.vdProdutosVps = async () => { const m = {}; for (const l of await vps('/api/links')) m[String(l.slug).toLowerCase()] = l.produto; return m; };
  window.vdDuplicarSlug = async (slug) => {
    try {
      if (typeof showPage === 'function') showPage('vendas');
      await window.vdCarregar();
      const i = LINHAS.findIndex((x) => String(x.link.slug).toLowerCase() === String(slug).toLowerCase());
      if (i < 0 || !LINHAS[i].camp) return false;
      await window.vdDuplicar(i);
      return true;
    } catch (err) { return false; }
  };

  window.vdDuplicar = async (i) => {
    const r = LINHAS[i];
    const base = r.link.slug.replace(/^v/, '');
    if (/^ret/.test(base) && !confirm(`${r.link.slug} já é um reteste. Sua regra é não retestar de novo.\n\nOK = duplicar mesmo assim`)) return;
    let n = 1, slugNovo = 'vret' + base;
    const existentes = new Set(LINHAS.map((x) => x.link.slug));
    while (existentes.has(slugNovo)) slugNovo = 'vret' + base + (++n);
    let post = null, targeting = null;
    try {
      const ads = await gGet(r.camp.id + '/ads', { fields: 'creative{source_instagram_media_id,effective_instagram_media_id}', limit: '5' });
      const cr = (ads.data && ads.data[0] && ads.data[0].creative) || {};
      post = cr.source_instagram_media_id || cr.effective_instagram_media_id || null;
      targeting = r.adset ? r.adset.targeting : null;
    } catch (err) { alert('Não consegui ler a campanha original: ' + err.message); }
    vdAbrirNova({ origem: r.link.slug, slugNovo: slugNovo.slice(0, 100), produto: r.link.produto, orcamento: r.adset ? Number(r.adset.daily_budget) / 100 : VCFG.orcamento, post, targeting });
  };

  function montarTargeting(pubId, salvo) {
    let t;
    if (pubId === '__copia' && DUPLICANDO && DUPLICANDO.targeting) t = JSON.parse(JSON.stringify(DUPLICANDO.targeting));
    else if (pubId && salvo) t = JSON.parse(JSON.stringify(salvo));
    else {
      t = { geo_locations: { countries: ['BR'] }, age_min: Number($('vd-n-imin').value) || 18, age_max: Number($('vd-n-imax').value) || 65 };
      if ($('vd-n-gen').value) t.genders = [Number($('vd-n-gen').value)];
    }
    // Instagram + Facebook, todos os posicionamentos dessas duas; Advantage de público desligado
    delete t.facebook_positions; delete t.instagram_positions; delete t.audience_network_positions; delete t.messenger_positions; delete t.threads_positions;
    delete t.device_platforms;
    t.publisher_platforms = ['facebook', 'instagram'];
    // igual ao que o Gerenciador grava com "Limitar mais o alcance": Advantage+ de público desligado,
    // com idade/gênero como ajuste individual (o Meta exige isso para aceitar a faixa de idade)
    t.targeting_automation = { advantage_audience: 0, individual_setting: { age: 1, gender: 1 } };
    return t;
  }

  window.vdCriar = async (soValidar) => {
    const L = (m, limpar) => logEm('vd-n-log', m, limpar);
    const slug = $('vd-n-slug').value.trim();
    const produto = $('vd-n-prod').value.trim();
    const orc = Number(String($('vd-n-orc').value).replace(',', '.'));
    const pubId = $('vd-n-pub').value;
    const status = $('vd-n-status').value;
    const ini = $('vd-n-ini').value;
    L(soValidar ? '🧪 Validando (nada é criado)…' : '🚀 Criando…', true);
    const erros = [];
    if (!RE_SLUG.test(slug)) erros.push('Nome: só letras minúsculas e números, sem espaço, de 6 a 100 caracteres.');
    if (!produto) erros.push('Cole o link do produto.');
    if (!(orc >= 1)) erros.push('Orçamento inválido.');
    if (!POST_SEL) erros.push('Escolha o post do Instagram.');
    if (!VCFG.datasetId) erros.push('Falta o ID do pixel em Configurar Vendas.');
    if (!VCFG.pageId || !VCFG.igId) erros.push('Falta a página/Instagram em Configurar Vendas.');
    if (!soValidar && !$('vd-n-estoque').checked) erros.push('Confirme que abriu o produto e ele está à venda (a API da Shopee mostra esgotado como normal).');
    if (erros.length) { erros.forEach((x) => L('✗ ' + x)); return; }

    let link = null, campId = null, criouLink = false;
    try {
      const { act } = contaMeta();
      // 1) VPS: link do redirecionador
      const existe = await vps('/api/links/' + slug).catch(() => null);
      if (existe && !soValidar && !confirm(`O link ${slug} já existe na VPS (produto: ${existe.produto}).\nOK = usar esse link existente`)) return L('Cancelado.');
      if (existe) {
        link = existe; L('✓ Link da VPS já existe: ' + link.link_do_anuncio);
        if (!soValidar && (existe.ativo === 0 || existe.ativo === false)) {
          await vps('/api/links/' + slug + '/ativo', { method: 'POST', body: { ativo: true } });
          L('✓ Link reativado na VPS');
        }
      }
      else {
        link = await vps('/api/links' + (soValidar ? '?validar=1' : ''), { method: 'POST', body: { slug, produto, rotulo: DUPLICANDO ? 'reteste de ' + DUPLICANDO.origem : '' } });
        criouLink = !soValidar;
        L((soValidar ? '✓ Link válido: ' : '✓ Link criado na VPS: ') + link.link_do_anuncio);
      }
      const urlAnuncio = link.link_do_anuncio;
      if (!/\/r\/[a-z0-9]+$/.test(urlAnuncio)) throw new Error('Link do anúncio inesperado: ' + urlAnuncio);

      // 2) campanha
      const pCamp = { name: slug, objective: 'OUTCOME_SALES', status: soValidar ? 'PAUSED' : status, special_ad_categories: [], buying_type: 'AUCTION', is_adset_budget_sharing_enabled: false };
      const camp = await gPost(act + '/campaigns', pCamp, soValidar);
      if (soValidar) L('✓ Campanha válida');
      else { campId = camp.id; L('✓ Campanha criada: ' + campId); }

      // 3) criativo (mesmo post do Instagram, botão Comprar agora com o link /r/)
      const pCriativo = {
        name: slug,
        object_id: VCFG.pageId,
        instagram_user_id: VCFG.igId,
        source_instagram_media_id: POST_SEL,
        call_to_action: { type: 'SHOP_NOW', value: { link: urlAnuncio } },
        degrees_of_freedom_spec: { creative_features_spec: {
          advantage_plus_creative: { enroll_status: 'OPT_OUT' },
          enhance_cta: { enroll_status: 'OPT_OUT' },
          text_optimizations: { enroll_status: 'OPT_OUT' },
          video_auto_crop: { enroll_status: 'OPT_OUT' },
        } },
        contextual_multi_ads: { enroll_status: 'OPT_OUT' },
      };
      const criativo = await gPost(act + '/adcreatives', pCriativo, soValidar);
      L(soValidar ? '✓ Criativo válido' : '✓ Criativo criado: ' + criativo.id);

      // 4) público
      let salvo = null;
      if (pubId && pubId !== '__copia') salvo = (await gGet(pubId, { fields: 'targeting' })).targeting;
      const targeting = montarTargeting(pubId, salvo);

      if (soValidar) {
        L('✓ Público montado: ' + (pubId ? 'público salvo/copiado' : `${targeting.age_min}–${targeting.age_max}, ${targeting.genders ? (targeting.genders[0] === 2 ? 'mulheres' : 'homens') : 'todos'}, Brasil`) + ' · Instagram + Facebook · Advantage de público desligado');
        L('ℹ O conjunto só pode ser validado junto com a criação (o Meta exige a campanha pronta). Se der erro nele na hora de criar, tudo é desfeito sozinho.');
        L('\n✅ Validação ok. Pode clicar em “Criar campanha”.');
        return;
      }

      // 5) conjunto
      const inicio = ini ? new Date(ini) : new Date(Date.now() + 15 * 60000);
      const pConj = {
        name: slug, campaign_id: campId, status: 'ACTIVE',
        daily_budget: String(Math.round(orc * 100)),
        billing_event: 'IMPRESSIONS', optimization_goal: 'OFFSITE_CONVERSIONS', bid_strategy: 'LOWEST_COST_WITHOUT_CAP',
        promoted_object: { pixel_id: VCFG.datasetId, custom_event_type: 'PURCHASE' },
        attribution_spec: [{ event_type: 'CLICK_THROUGH', window_days: 7 }, { event_type: 'VIEW_THROUGH', window_days: 1 }, { event_type: 'ENGAGED_VIDEO_VIEW', window_days: 1 }],
        targeting,
        start_time: inicio.toISOString(),
      };
      await gPost(act + '/adsets', pConj, true); // valida antes
      const conj = await gPost(act + '/adsets', pConj);
      L('✓ Conjunto criado: ' + conj.id + ' · ' + brl(orc) + '/dia');

      // 6) anúncio
      const pAd = { name: slug, adset_id: conj.id, creative: { creative_id: criativo.id }, status: 'ACTIVE' };
      await gPost(act + '/ads', pAd, true);
      const ad = await gPost(act + '/ads', pAd);
      L('✓ Anúncio criado: ' + ad.id);

      L(`\n✅ Pronto! ${slug} ${status === 'ACTIVE' ? 'liga sozinha em ' + inicio.toLocaleString('pt-BR') : 'foi criada PAUSADA — ative pela lista quando quiser'}.`);
      avisar('Campanha de Vendas criada: ' + slug, 'ok');
      DUPLICANDO = null;
      vdCarregar();
    } catch (err) {
      L('✗ ' + err.message);
      if (!soValidar) {
        if (campId) { L('↩ Desfazendo: apagando a campanha criada pela metade…'); await gDelete(campId); }
        if (criouLink) { L('↩ Desfazendo: apagando o link criado na VPS…'); await vps('/api/links/' + slug, { method: 'DELETE' }).catch((x) => L('  (não deu: ' + x.message + ')')); }
        L('Nada ficou pela metade. Corrija e tente de novo.');
      }
    }
  };

  // ───────────────────────────── ganchos na AfiliDash
  const _showPage = window.showPage;
  if (typeof _showPage === 'function') {
    window.showPage = function (id, btn) {
      const r = _showPage.apply(this, arguments);
      if (id === 'vendas') { montarPagina(); vdCarregar(); }
      return r;
    };
  }
})();
