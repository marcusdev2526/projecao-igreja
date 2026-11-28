// Pergunta com campo de texto (no lugar do prompt() do navegador, que não existe no aplicativo do Windows)
export function askText(label, def = '', { ok = 'OK', type = 'text', hint = '' } = {}) {
  return new Promise((resolve) => {
    const d = document.createElement('dialog');
    d.className = 'modal ask-dlg';
    d.innerHTML = `<form method="dialog" class="ask-body"><label class="ask-l"></label><input class="search ask-in" autocomplete="off"><p class="muted small ask-h"></p>
      <div class="ask-acts"><button type="button" class="btn sm" value="cancel">Cancelar</button><button class="btn sm primary" value="ok"></button></div></form>`;
    d.querySelector('.ask-l').textContent = label;
    d.querySelector('.ask-h').textContent = hint;
    d.querySelector('.ask-h').hidden = !hint;
    const inp = d.querySelector('.ask-in');
    inp.type = type;
    inp.value = def ?? '';
    d.querySelector('.btn.primary').textContent = ok;
    let val = null;
    d.querySelector('[value="cancel"]').onclick = () => d.close();
    d.querySelector('form').onsubmit = (e) => { e.preventDefault(); val = inp.value; d.close(); };
    d.addEventListener('close', () => { d.remove(); resolve(val); });
    document.body.appendChild(d);
    d.showModal();
    inp.focus();
    inp.select();
  });
}
window.askText = askText;
