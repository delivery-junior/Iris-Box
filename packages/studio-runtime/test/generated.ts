// docs/STUDIO.md 4.7 의 생성 코드(예제 네 기능)를 그대로 옮긴 것. 다른 점은 둘: `studio` 를 인자로 받는다
// (테스트마다 가짜 환경 위의 런타임을 쓰려고), ChatContext 를 형으로만 import 한다(이 저장소의 lint 규칙). 데코레이터는 node-iris 의 진짜 것이다.
import './cwd.ts';
import {
  BatchController,
  BotCommand,
  type ChatContext,
  Command,
  HasParam,
  HasRole,
  MessageController,
  NewMemberController,
  OnMessage,
  Prefix,
  Schedule,
} from '@delivery-junior/node-iris';
import type { StudioRuntime } from '../src/index.ts';

export function generated(studio: StudioRuntime) {
  const hello = (() => {
    const F = studio.feature('hello');

    // 인사 — 인사에 답합니다
    @MessageController
    class Studio_hello {
      @OnMessage
      async run(context: ChatContext) {
        if (!F.matches(context)) return;
        if (!(await F.allows(context))) return;
        const vars = await F.vars(context);
        await F.reply(context, 'steps/0', vars);
      }
    }
    return Studio_hello;
  })();

  const lookupScore = (() => {
    const F = studio.feature('lookup-score');

    // 점수 조회 — /점수 [이름] — 이름으로 점수를 찾아 카드로 보냅니다
    @Prefix('/')
    @MessageController
    class Studio_lookup_score {
      @BotCommand(['점수', 'score'], {
        description: '/점수 [이름] — 이름으로 점수를 찾아 카드로 보냅니다',
        category: '조회',
      })
      @HasRole((context: ChatContext) => F.isEnabledIn(context), '켜진 방')
      @HasParam
      async run(context: ChatContext) {
        if (!(await F.allows(context))) return;
        const vars = await F.vars(context);

        // steps/0 http → result
        try {
          vars.result = await F.http('steps/0', vars);
        } catch (error) {
          await F.fail(context, 'steps/0', vars, error);
          return;
        }

        // steps/1 branch
        if (F.test('steps/1/cases/0/when', vars)) {
          await F.reply(context, 'steps/1/cases/0/do/0', vars);
          return;
        } else if (F.test('steps/1/cases/1/when', vars)) {
          await F.reply(context, 'steps/1/cases/1/do/0', vars);
          return;
        }

        // steps/2 kakaolink (못 보내면 폴백 문구를 보낸다)
        await F.card(context, 'steps/2', vars);
      }
    }
    return Studio_lookup_score;
  })();

  const morningNotice = (() => {
    const F = studio.feature('morning-notice');

    // 아침 공지
    @BatchController
    class Studio_morning_notice {
      @Schedule(20_000, 'studio:morning-notice')
      async tick() {
        if (!(await F.due())) return;
        const vars = await F.vars(null);
        await F.send(null, 'steps/0', vars);
      }
    }
    return Studio_morning_notice;
  })();

  const welcome = (() => {
    const F = studio.feature('welcome');

    // 환영 인사
    @NewMemberController
    class Studio_welcome {
      @Command
      async run(context: ChatContext) {
        if (!(await F.allows(context))) return;
        const vars = await F.vars(context);
        await F.reply(context, 'steps/0', vars);
        await F.send(context, 'steps/1', vars);
      }
    }
    return Studio_welcome;
  })();

  return { hello, lookupScore, morningNotice, welcome };
}

/** 샌드박스가 찾을 등록표: 이 런타임의 생성 컨트롤러만 (전역 등록표에는 다른 테스트의 것도 들어 있다) */
export function registry(
  classes: ReturnType<typeof generated>
): Map<string, Array<new () => unknown>> {
  return new Map([
    ['message', [classes.hello, classes.lookupScore]],
    ['new_member', [classes.welcome]],
    ['batch', [classes.morningNotice]],
  ]);
}
