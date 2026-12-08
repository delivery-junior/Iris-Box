// 화면 비교용: 진짜 화면 틀(Shell)과 실행 화면을 고정된 가짜 백엔드 응답으로 그린다 (build.mjs 가 묶는다).
// 주소 끝 #home(설정을 마친 홈) · #home-empty(처음 실행 — "나중에 하기" 뒤의 설정 진행 카드) · #setup · #screen · #settings 로 상황을 고른다.
// 처음 실행이면 마법사 1단계가 먼저 보인다. "나중에 하기"와 단계 넘기기는 e2e/visual.mjs 가 누른다.
// 브라우저에서 돌므로 계약의 스키마(→ Node 모듈)를 불러오지 않는다 — 응답의 모양은 단위 테스트(fake-client.ts)가 계약으로 검사한다.
import '@iris-box/ui/base.css';
import type { MethodName, RpcClient } from '@iris-box/contract';
import { createRoot } from 'react-dom/client';
import { Shell } from '../../../../src/renderer/shell/Shell.tsx';

type Scenario = 'home' | 'home-empty' | 'setup' | 'screen' | 'settings';

const READY = {
  driver: 'vm',
  phase: 'ready',
  android: { booted: true },
  kakaoTalk: { installed: true, version: '26.10.0', loggedIn: true },
  irisEx: { reachable: true, version: '0.1.0', realtimeMode: 'inotify' },
};
const ABSENT = {
  driver: 'vm',
  phase: 'absent',
  android: { booted: false },
  kakaoTalk: { installed: false, loggedIn: false },
  irisEx: { reachable: false },
};

const COMMON: Partial<Record<MethodName, unknown>> = {
  'app.ping': { nonce: 'home', backendVersion: '0.0.1', uptimeMs: 5 },
  'runtime.probe': {
    selected: 'vm',
    probes: [
      {
        driver: 'direct',
        usable: false,
        checks: [
          {
            level: 'fail',
            title: 'binder',
            detail: 'binder_linux 모듈이 없습니다',
          },
        ],
      },
      {
        driver: 'vm',
        usable: true,
        accelerator: 'kvm',
        checks: [
          { level: 'ok', title: '가상화 가속 (KVM)' },
          { level: 'ok', title: 'QEMU 8.2.2' },
          {
            level: 'warn',
            title: '화면 인코더',
            detail: '/dev/dma_heap/system 없음 — 화면 보기가 안 될 수 있습니다',
          },
        ],
      },
    ],
  },
  'runtime.accelerator': {
    accelerator: 'kvm',
    label: 'KVM',
    available: true,
    reason: 'ready',
    detail: 'KVM',
    canEnable: false,
    slow: false,
  },
  // Linux(KVM) 화면이라 제어 채널 칸은 보이지 않는다 (Windows 만)
  'runtime.controlChannel': { required: false, allowed: false },
  'runtime.artifacts': {
    artifacts: [
      {
        id: 'qemu',
        version: '미정',
        bytes: 0,
        license: 'GPL-2.0-only',
        sourceUrl: '미정',
        installed: false,
      },
      {
        id: 'guest-image',
        version: '미정',
        bytes: 0,
        license: 'GPL-2.0-only',
        sourceUrl: '미정',
        installed: false,
      },
      {
        id: 'scrcpy',
        version: '5.0.1',
        bytes: 17_883_742,
        license: 'Apache-2.0',
        sourceUrl: 'https://github.com/Genymobile/scrcpy/tree/v5.0.1',
        installed: false,
      },
      {
        id: 'iris-ex-apk',
        version: '미정',
        bytes: 0,
        license: 'MIT',
        sourceUrl: '미정',
        installed: false,
      },
    ],
  },
  'studio.projects': {
    projects: [{ id: 'p1', name: '막내봇', dir: '/home/me/bot' }],
  },
  'bot.status': { state: 'stopped', restartPending: false },
  'studio.project': {
    project: {
      schemaVersion: 2,
      id: 'my-bot',
      name: '막내봇',
      bot: {
        name: '막내봇',
        prefix: '/',
        timezone: 'Asia/Seoul',
        admins: [],
        testRoomIds: [],
      },
      connection: { profile: 'local' },
      secrets: [],
      network: {
        allowedHosts: [
          { host: 'nas.home.arpa', ports: [5000], note: '집 NAS' },
        ],
      },
      generator: { version: '1.0.0' },
    },
    rooms: { schemaVersion: 1, rooms: {} },
    issues: [],
    // 허용 주소 목록은 이미 확인한 것으로 (처음 연 프로젝트의 확인 카드는 단위 테스트가 본다)
    allowedHostsAcknowledged: true,
  },
  'bot.runner': {
    selected: 'bundled',
    system: { path: '/usr/local/bin/node', version: 'v24.1.0', usable: true },
  },
  'app.editors': {
    editors: [
      { id: 'vscode', name: 'Visual Studio Code' },
      { id: 'zed', name: 'Zed' },
    ],
  },
};

const CONNECTED = {
  connections: [
    {
      profileId: 'local',
      name: '이 컴퓨터',
      kind: 'local',
      origin: '127.0.0.1:3000',
      state: 'connected',
      botId: '400000001',
      serverVersion: '0.1.0',
    },
  ],
};

function client(scenario: Scenario): RpcClient {
  const empty = scenario === 'home-empty' || scenario === 'setup';
  const answers: Partial<Record<MethodName, unknown>> = {
    ...COMMON,
    'runtime.status': empty ? ABSENT : READY,
    'iris.connections': empty ? { connections: [] } : CONNECTED,
  };
  return {
    call: ((method: MethodName) =>
      method in answers
        ? Promise.resolve(answers[method])
        : Promise.reject(
            Object.assign(new Error(method), { code: 'not-implemented' })
          )) as RpcClient['call'],
    subscribe: () => () => {},
  };
}

// "N초 전 갱신" 이 찍는 순간에 따라 바뀌지 않게 시계를 멈춘다
const FIXED_NOW = Date.UTC(2026, 11, 7, 5, 0, 0);
Date.now = () => FIXED_NOW;

const hash = window.location.hash.slice(1);
const scenario: Scenario = (
  ['home', 'home-empty', 'setup', 'screen', 'settings'] as const
).includes(hash as Scenario)
  ? (hash as Scenario)
  : 'home';

// 화면 쪽에 남기는 것(처음 설정 진행, 활동 기록)은 찍을 때마다 정해 둔다 — 한 창에서 여러 장을 찍으므로 앞 장의 값이 남지 않게.
// 정상 홈은 처음 설정을 마친 것으로, 나머지는 처음 실행으로. 정상 홈의 활동 기록에는 줄 몇 개(하나는 어제)를 넣는다.
window.localStorage.clear();
if (scenario === 'home') {
  window.localStorage.setItem(
    'iris-box.setup',
    JSON.stringify({
      path: 'local',
      done: [
        'notice',
        'check',
        'download',
        'android',
        'kakao',
        'login',
        'verify',
      ],
    })
  );
  window.localStorage.setItem(
    'iris-box.activity',
    JSON.stringify([
      {
        id: 4,
        atMs: FIXED_NOW - 4_000,
        text: '안드로이드 실행 중',
        tone: 'good',
      },
      { id: 3, atMs: FIXED_NOW - 61_000, text: '부팅 기다리는 중' },
      { id: 2, atMs: FIXED_NOW - 62_000, text: '안드로이드 부팅 중' },
      {
        id: 1,
        atMs: FIXED_NOW - 86_400_000,
        text: 'Iris-EX가 응답하지 않습니다',
        tone: 'warn',
      },
    ])
  );
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <Shell
    connection={{ state: 'connected', client: client(scenario) }}
    status={{ state: 'ready', secretProtection: 'os' }}
    // 앱 판은 고정 값 — 판이 바뀌어도 기준 그림이 그대로다
    version="0.0.1-rc.5"
    initialRoute={
      scenario === 'screen'
        ? 'screen'
        : scenario === 'settings'
          ? 'settings'
          : 'home'
    }
    pick={async () => ({ canceled: true })}
    // 설정의 "앱 종료" (main 의 설정) — 기본값 묻기
    quitBehavior={{ get: async () => 'ask', set: async (value) => value }}
  />
);
