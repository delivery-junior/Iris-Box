import { describe, expect, it } from 'vitest';
import type { EventPayload } from '@iris-box/contract';
import { EventBus } from '../../src/events/index.ts';

type BotStatus = EventPayload<'bot.statusChanged'>;
const status = (state: BotStatus['state']): BotStatus => ({
  state,
  restartPending: false,
});

describe('EventBus', () => {
  it('scope 로 나누어 보내고, scope 없이 구독하면 모두 받는다', () => {
    const bus = new EventBus();
    const p1: string[] = [];
    const all: string[] = [];
    const other: unknown[] = [];
    const s1 = bus
      .on('bot.statusChanged', 'p1')
      .subscribe((s) => p1.push(s.state));
    const s2 = bus.on('bot.statusChanged').subscribe((s) => all.push(s.state));
    const s3 = bus.on('runtime.progress').subscribe((p) => other.push(p));
    bus.publish('bot.statusChanged', status('starting'), { scope: 'p1' });
    bus.publish('bot.statusChanged', status('running'), { scope: 'p2' });
    expect(p1).toEqual(['starting']);
    expect(all).toEqual(['starting', 'running']);
    expect(other).toEqual([]);
    s1.unsubscribe();
    s2.unsubscribe();
    s3.unsubscribe();
  });

  it('retain 한 마지막 값을 늦게 구독한 쪽에 먼저 준다', () => {
    const bus = new EventBus();
    bus.publish('bot.statusChanged', status('starting'), {
      scope: 'p1',
      retain: true,
    });
    bus.publish('bot.statusChanged', status('running'), {
      scope: 'p1',
      retain: true,
    });
    bus.publish('runtime.progress', { step: 's', message: 'm' });
    expect(bus.latest('bot.statusChanged', 'p1')?.state).toBe('running');
    expect(bus.latest('bot.statusChanged', 'p2')).toBeUndefined();
    expect(bus.latest('runtime.progress')).toBeUndefined();
    const got: string[] = [];
    bus.on('bot.statusChanged', 'p1').subscribe((s) => got.push(s.state));
    expect(got).toEqual(['running']);
  });

  it('남겨 둔 값을 받는 자리에서 publish 해도 빠지거나 순서가 바뀌지 않는다', () => {
    const bus = new EventBus();
    bus.publish('bot.statusChanged', status('starting'), {
      scope: 'p1',
      retain: true,
    });
    const got: string[] = [];
    bus.on('bot.statusChanged', 'p1').subscribe((s) => {
      got.push(s.state);
      if (s.state === 'starting') {
        bus.publish('bot.statusChanged', status('running'), { scope: 'p1' });
      } else if (s.state === 'running') {
        bus.publish('bot.statusChanged', status('stopping'), { scope: 'p1' });
      }
    });
    bus.publish('bot.statusChanged', status('stopped'), { scope: 'p1' });
    expect(got).toEqual(['starting', 'running', 'stopping', 'stopped']);
  });

  it('끝내면 구독이 끝나고, 그 뒤의 publish 는 아무 일도 하지 않는다', () => {
    const bus = new EventBus();
    let completed = 0;
    bus.on('app.log').subscribe({ complete: () => (completed += 1) });
    bus.complete();
    expect(completed).toBe(1);
    bus.publish(
      'runtime.progress',
      { step: 's', message: 'm' },
      { retain: true }
    );
    expect(bus.latest('runtime.progress')).toBeUndefined();
  });
});
