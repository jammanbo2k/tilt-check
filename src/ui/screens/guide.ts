// 사용 안내: 휴대폰 케이스 / 기준 부재 / 측정 부재
import { h, html } from '../dom';
import { screen } from '../layout';
import { app } from '../state';
import { coverGuideHTML } from '../../viz/guides';
import { memberGuide } from './measure';
import { towerPlanSVG, towerPlacement, placementText } from '../../viz/tower';
import { autoRootLabels } from '../../math/compare';

type K = 'cover' | 'ref' | 'tgt';

export function guideScreen(_p: any, q: URLSearchParams): HTMLElement {
  let cur: K = (q.get('k') as K) || 'cover';
  const host = h('div');
  const items: [K, string][] = [['cover', '휴대폰 케이스'], ['ref', '기준 부재'], ['tgt', '측정 부재']];
  const btns = items.map(([k, label]) => h('button', { class: `seg ${k === cur ? 'on' : ''}`, onclick: () => { cur = k; draw(); } }, label));
  const draw = () => {
    btns.forEach((b, i) => b.classList.toggle('on', items[i][0] === cur));
    const align = app.settings.standardAlign;
    const edge = app.settings.standardRootEdge;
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
          : h('div', null, memberGuide('TARGET', align), h('div', { class: 'card' }, h('h3', null, '휴대폰 놓는 법 (회사 표준)'),
            html(towerPlanSVG(align, edge, autoRootLabels(align, edge), { size: 240 })),
            h('p', { class: 'hint' }, `${placementText(towerPlacement(align, edge), autoRootLabels(align, edge)).short}. 표준은 설정 → 회사 표준 정렬에서 바꿉니다.`)),
            h('div', { class: 'card' }, h('h3', null, '고르는 기준'),
            h('ul', { class: 'notes' },
              h('li', null, '부재 이면부 외판에 붙는 브라켓입니다. ① 수평판, ② 수직판(외판에 직각인 삼각판), ③ 브라켓(외판과 나란한 삼각판)이 십자로 짜여 있습니다.'),
              h('li', null, '브라켓은 두 타입입니다. 타워브라켓(T.BKT.)은 수평판 400×430×20t(외판 방향 400), 지주브라켓(S.BKT.)은 360×360×20t입니다. 첫 측정 결과에서 타입을 고르면 수정 안내가 모서리 이동량(mm)으로 나옵니다.'),
              h('li', null, '① 수평판의 한 변과 ② 수직판의 뒤쪽 긴 변이 외판에 붙습니다. 이 외판 접합 변이 루트입니다.'),
              h('li', null, '수정은 앞뒤(루트를 축으로 바깥쪽 끝 올리기·내리기)와 좌우(한쪽 끝을 축으로) 두 가지입니다.'),
              h('li', null, '② 수직판 방향은 PIECE마다 달라 휴대폰 머리 방향도 기준 때와 다릅니다. 앱이 자이로로 그 차이를 이어받으니, 기준을 잰 뒤에는 앱을 켠 채(주머니 모드) 들고 오세요. 화면이 꺼지면 기준을 다시 재야 합니다.')))));
  };
  draw();
  const purpose = h('details', { class: 'card more' }, h('summary', null, '이 앱이 하는 일과 하지 않는 일'),
    h('ul', { class: 'notes' },
      h('li', null, h('b', null, '하는 일: '), '브라켓 ① 수평판이 같은 블록의 기준 STIFFENER와 평행한지 현장에서 확인하고, 가용접 단계에서 어느 쪽을 얼마나 고칠지 알려 줍니다.'),
      h('li', null, h('b', null, '하지 않는 일: '), '검사 성적서나 정식 계측을 대신하지 않습니다. 위치(마킹선)·치수·용접 품질은 보지 않습니다.'),
      h('li', null, h('b', null, '확실하지 않으면: '), '합격으로 처리하지 않고 이유와 다음에 할 일을 알려 줍니다.')));
  return screen('사용 안내', '#/', purpose, h('div', { class: 'segbar guide-tabs' }, btns), host);
}
