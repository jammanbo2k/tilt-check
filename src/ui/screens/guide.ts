// 사용 안내: 휴대폰 케이스 / 기준 부재 / 측정 부재
import { h, html } from '../dom';
import { screen } from '../layout';
import { app } from '../state';
import { coverGuideHTML } from '../../viz/guides';
import { memberGuide } from './measure';

type K = 'cover' | 'ref' | 'tgt';

export function guideScreen(_p: any, q: URLSearchParams): HTMLElement {
  let cur: K = (q.get('k') as K) || 'cover';
  const host = h('div');
  const items: [K, string][] = [['cover', '휴대폰 케이스'], ['ref', '기준 부재'], ['tgt', '측정 부재']];
  const btns = items.map(([k, label]) => h('button', { class: `seg ${k === cur ? 'on' : ''}`, onclick: () => { cur = k; draw(); } }, label));
  const draw = () => {
    btns.forEach((b, i) => b.classList.toggle('on', items[i][0] === cur));
    const align = app.settings.standardAlign;
    host.replaceChildren(
      cur === 'cover'
        ? h('div', { class: 'card' }, h('h3', null, '측정할 수 없는 케이스'), h('p', { class: 'muted' }, '뒷면이 바닥에 3점 이상 닿아 고정되어야 합니다. 접촉면이 작거나 두께가 고르지 않은 케이스는 측정 중 흔들리거나 미끄러집니다.'), html(coverGuideHTML()),
          h('p', { class: 'hint' }, '카메라 돌출부는 보정으로 잡습니다. 그래도 흔들리면 얇은 평판(지그)에 고정하고, 설정의 케이스 상태를 바꿔 다시 보정하세요.'))
        : cur === 'ref'
          ? h('div', null, memberGuide('REFERENCE', align), h('div', { class: 'card' }, h('h3', null, '고르는 기준'),
            h('ul', { class: 'notes' },
              h('li', null, 'FRAME 부재에 붙은 STIFFENER입니다.'),
              h('li', null, '윗면이 DECK 주판과 평행해야 합니다.'),
              h('li', null, '블록마다 하나를 정해 두고, 그 블록의 모든 측정 부재와 비교합니다.'),
              h('li', null, '기준은 60분마다 다시 잽니다. 블록이 움직이거나 햇빛에 휘면 값이 바뀝니다.'))))
          : h('div', null, memberGuide('TARGET', align), h('div', { class: 'card' }, h('h3', null, '고르는 기준'),
            h('ul', { class: 'notes' },
              h('li', null, '부재 이면부 외판에 붙는 타워 브라켓입니다 (수평판, 수직판, 브라켓으로 구성).'),
              h('li', null, '휴대폰은 수평판에 올리고, 정해진 변을 수직판에 붙입니다.'),
              h('li', null, '외판에 붙은 수평판의 변이 루트입니다. 각도를 바꿀 때 루트는 외판에서 떨어지지 않게 합니다.')))));
  };
  draw();
  return screen('사용 안내', '#/', h('div', { class: 'segbar guide-tabs' }, btns), host);
}
