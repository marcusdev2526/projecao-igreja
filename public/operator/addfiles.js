// "+ Arquivo" na Projeção: qualquer arquivo (imagem, vídeo, áudio, PowerPoint, PDF, letra de louvor),
// do computador ou do celular (QR), vai direto para a projeção, na qualidade original. Depois dá para renomear.
import { sendFiles } from '/shared/uploader.js';

const KIND_IC = { song: '♪', media: '▶', deck: '▤', text: '✎', seq: '▤' };
export function initAddFiles({ api, toast, esc, socket, getService, openService, askText }) {
  const $ = (id) => document.getElementById(id);
  let before = new Set(), errors = [], loteMade = false, shareUrl = '';
  $('afLote').onchange = () => { $('afLoteName').hidden = !$('afLote').checked; if ($('afLote').checked) $('afLoteName').focus(); };
  $('afCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(shareUrl); toast('Link copiado. Cole no WhatsApp para a pessoa enviar os arquivos.'); }
    catch { window.prompt('Copie o link:', shareUrl); }
  };
  $('afWa').onclick = () => {
    const svc = getService();
    const msg = `Envie aqui os arquivos para a projeção${svc ? ' (' + svc.title + ')' : ''} — vídeo, imagem, PowerPoint ou PDF. Abra no celular conectado ao Wi-Fi da igreja:\n${shareUrl}`;
    const u = 'https://wa.me/?text=' + encodeURIComponent(msg);
    if (window.projApp?.openExternal) window.projApp.openExternal(u); else window.open(u, '_blank');
  };

  let toLote = null; // { loteId, loteName }: arquivos vão para dentro deste lote
  async function open(opts = {}) {
    toLote = opts.loteId ? opts : null;
    $('addFileDlg').querySelector('h2').textContent = toLote ? `Adicionar ao lote “${toLote.loteName || 'Lote'}”` : 'Adicionar à projeção';
    $('afLote').closest('label').hidden = !!toLote;
    const svc = getService();
    if (!svc) return toast('Abra um culto primeiro');
    before = new Set(svc.items.map((x) => x.id));
    errors = [];
    loteMade = false;
    $('afLote').checked = false; $('afLoteName').hidden = true; $('afLoteName').value = '';
    $('afList').innerHTML = '';
    $('afListH').hidden = true;
    $('afProg').hidden = true;
    $('afSvc').textContent = 'Vai para: ' + svc.title;
    $('addFileDlg').showModal();
    try {
      const r = await api('/api/qr?path=' + encodeURIComponent('/enviar.html?s=' + svc.id));
      $('afQr').src = r.qr; $('afUrl').textContent = r.url; shareUrl = r.url;
    } catch { $('afQr').removeAttribute('src'); }
  }
  $('addFileBtn').onclick = () => open();
  $('afClose').onclick = () => $('addFileDlg').close();
  $('afPick').onclick = () => $('afFile').click();
  $('afFile').onchange = () => { const f = [...$('afFile').files]; $('afFile').value = ''; if (f.length) send(f); };
  const dz = $('afDrop');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add('over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('over'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.remove('over'); const f = [...(e.dataTransfer?.files || [])]; if (f.length) send(f); });

  async function send(files) {
    const svc = getService();
    if (!svc) return;
    $('afProg').hidden = false;
    const had = new Set(svc.items.map((x) => x.id));
    const res = await sendFiles(files, {
      serviceId: svc.id,
      asDeck: $('afDeck').checked,
      status: (t, p) => { $('afStatus').textContent = t; $('afBar').style.width = Math.round((p || 0) * 100) + '%'; },
    });
    errors.push(...res.filter((r) => !r.ok));
    const okN = res.filter((r) => r.ok).length;
    $('afStatus').textContent = errors.length ? `${okN} na projeção · ${errors.length} com erro` : `${okN} na projeção ✓`;
    $('afBar').style.width = '100%';
    await openService(svc.id);
    // o que entrou agora (o servidor já pôs no topo da projeção)
    const fresh = getService().items.filter((x) => !had.has(x.id) && x.kind !== 'block').map((x) => x.id);
    if (fresh.length && toLote) await window.__addToLote(toLote.loteId, fresh);
    else if (fresh.length && $('afLote').checked) {
      if (!loteMade) {
        const title = $('afLoteName').value.trim() || 'Lote de arquivos';
        loteMade = (await api(`/api/services/${svc.id}/items`, { method: 'POST', body: { kind: 'block', title, text: JSON.stringify({ color: 'outro', lote: true, ids: [] }) } })).id;
        await openService(svc.id);
        const ids = getService().items.map((x) => x.id).filter((x) => x !== loteMade && !fresh.includes(x));
        await api(`/api/services/${svc.id}/reorder`, { method: 'POST', body: { ids: [loteMade, ...ids] } });
      }
      await window.__addToLote(loteMade, fresh);
    }
    paint();
  }
  // tudo que entrou na projeção desde que a janela abriu (inclusive o que veio do celular)
  function paint() {
    const svc = getService();
    if (!svc || !$('addFileDlg').open) return;
    const fresh = svc.items.filter((x) => !before.has(x.id) && x.kind !== 'block');
    $('afListH').hidden = !fresh.length && !errors.length;
    $('afList').innerHTML = fresh.map((it) => it.kind === 'song'
      ? `<div class="af-row"><span class="ic">♪</span><input value="${esc(it.song_title || '')}" disabled title="Louvor: o nome vem da letra (Editar letra)"><span class="st ok">✓ enviado</span></div>`
      : `<div class="af-row" data-id="${it.id}"><span class="ic">${KIND_IC[it.kind] || '•'}</span><input value="${esc(it.title || '')}" maxlength="80" title="Clique para mudar o nome"><span class="st ok">✓ enviado</span></div>`).join('')
      + errors.map((r) => `<div class="af-row err"><span class="ic">!</span><input value="${esc(r.name)}" disabled><span class="st" title="${esc(r.error || '')}">${esc((r.error || 'erro').slice(0, 60))}</span></div>`).join('');
  }
  $('afList').addEventListener('change', async (e) => {
    const row = e.target.closest('.af-row[data-id]');
    if (!row) return;
    const svc = getService();
    const it = svc.items.find((x) => x.id === +row.dataset.id);
    const title = e.target.value.trim();
    if (!it || !title) return;
    await api('/api/items/' + it.id, { method: 'PUT', body: { title, text: it.text } });
    await openService(svc.id);
    toast('Nome trocado');
  });
  $('afList').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
  socket.on('service-changed', ({ id }) => { if ($('addFileDlg').open && getService()?.id === id) setTimeout(paint, 500); });

  // renomear direto na lista da projeção (botão ✎ do item)
  async function rename(id) {
    const svc = getService();
    const it = svc?.items.find((x) => x.id === id);
    if (!it) return;
    const v = await askText('Novo nome:', it.title || '');
    if (v == null || !v.trim()) return;
    await api('/api/items/' + id, { method: 'PUT', body: { title: v.trim().slice(0, 80), text: it.text } });
    await openService(svc.id);
  }
  return { rename, open };
}
