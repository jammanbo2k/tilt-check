// 사용 안내: 휴대폰 케이스 / 기준 부재 / 측정 부재
import { h, html } from '../dom';
import { screen } from '../layout';
import { app } from '../state';
import { coverGuideHTML } from '../../viz/guides';
import { memberGuide } from './measure';
import { towerPlanSVG } from '../../viz/tower';
import { autoRootLabels } from '../../math/compare';

type K = 'cover' | 'ref' | 'tgt';

export function guideScreen(_p: any, q: URLSearchParams): HTMLElement {
  let cur: K = (q.get('k') as K) || 'ref';
  const host = h('div');
  const items: [K, string][] = [['ref', '① 기준'], ['tgt', '② 브라켓'], ['cover', '케이스']];
  const btns = items.map(([k, label]) => h('button', { class: `seg ${k === cur ? 'on' : ''}`, onclick: () => { cur = k; draw(); } }, label));
  const draw = () => {
    btns.forEach((b, i) => b.classList.toggle('on', items[i][0] === cur));
    const align = app.settings.standardAlign;
    const edge = app.settings.standardRootEdge;
    host.replaceChildren(
      cur === 'cover'
        ? h('div', { class: 'card' }, h('h3', null, '✖ 케이스는 빼세요'), html(coverGuideHTML()))
        : cur === 'ref'
          ? h('div', null, memberGuide('REFERENCE', align), h('div', { class: 'card' },
            h('ul', { class: 'notes big-steps' },
              h('li', null, 'FRAME에 붙은 STIFFENER 윗면'),
              h('li', null, '블록마다 한 번'),
              h('li', null, '많이 기울어진 블록은 두 번 놓기'))))
          : h('div', null, memberGuide('TARGET', align), h('div', { class: 'card' },
            html(towerPlanSVG(align, edge, autoRootLabels(align, edge), { size: 240 })),
            h('ul', { class: 'notes big-steps' },
              h('li', null, '기준 다음에는 화면을 끄지 말고 가세요'),
              h('li', null, '가용접 때 측정하세요')))));
  };
  draw();
  const purpose = h('details', { class: 'card more' }, h('summary', null, '이 앱이 하는 일과 하지 않는 일'),
    h('ul', { class: 'notes' },
      h('li', null, h('b', null, '하는 일: '), '브라켓 ① 수평판이 기준과 평행한지 확인하고, 고칠 방향을 알려 줍니다.'),
      h('li', null, h('b', null, '하지 않는 일: '), '정식 검사를 대신하지 않습니다. 위치·치수·용접은 보지 않습니다.')));
  return screen('사용 안내', '#/', purpose, h('div', { class: 'segbar guide-tabs' }, btns), host);
}
