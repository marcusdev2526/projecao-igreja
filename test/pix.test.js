// Pix copia e cola (BR Code): confere com o exemplo do manual do Banco Central
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc16, pixPayload, guessKeyType, normalizeKey, formatKey } from '../public/shared/pix.js';

test('CRC do exemplo do Banco Central', () => {
  const ex = '00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR5913Fulano de Tal6008BRASILIA62070503***6304';
  assert.equal(crc16(ex), '1D3D');
  assert.equal(pixPayload({ key: '123e4567-e12b-12d1-a456-426655440000', name: 'Fulano de Tal', city: 'BRASILIA' }), ex.replace('BRASILIA', 'BRASILIA') + '1D3D');
});

test('chaves: telefone, CPF, CNPJ, e-mail', () => {
  assert.equal(guessKeyType('(22) 99876-5432'), 'telefone');
  assert.equal(normalizeKey('(22) 99876-5432'), '+5522998765432');
  assert.equal(formatKey('22998765432', 'telefone'), '(22) 99876-5432');
  assert.equal(guessKeyType('123.456.789-09'), 'cpf');
  assert.equal(normalizeKey('123.456.789-09', 'cpf'), '12345678909');
  assert.equal(guessKeyType('12.345.678/0001-95'), 'cnpj');
  assert.equal(guessKeyType('Tesouraria@Igreja.org'), 'email');
  assert.equal(normalizeKey('Tesouraria@Igreja.org'), 'tesouraria@igreja.org');
});

test('valor, nome com acento e cidade', () => {
  const p = pixPayload({ key: '22998765432', keyType: 'telefone', name: 'João da Conceição', city: 'Macaé', amount: 50 });
  assert.match(p, /0114\+5522998765432/);
  assert.match(p, /540550\.00/);
  assert.match(p, /5917Joao da Conceicao/);
  assert.match(p, /6005MACAE/);
  assert.equal(p.slice(-4), crc16(p.slice(0, -4)));
});

import { withAutoKeywords } from '../public/shared/enhance.js';
test('destaque automático só quando a letra não tem destaque', () => {
  const plainSong = 'Louvor\n\n[Verso]\nEu não vejo a hora de Te encontrar\nEu não vejo a hora de Te abraçar\n';
  assert.match(withAutoKeywords(plainSong, { title: 'Louvor' }), /\*encontrar\*/);
  const marked = 'Louvor\n\n[Verso]\nEu não vejo a hora de Te *ENCONTRAR*\n';
  assert.equal(withAutoKeywords(marked), marked);
});
