// bot 영역의 주입 토큰. BotManager 는 studio 영역도 쓴다 (다시 읽기, 샌드박스, 손코드 명령).
export const BOT_MANAGER = Symbol('iris-box.botManager');
/** 봇의 접속 정보를 찾는 것 (ConnectionResolver — 데스크톱은 iris 영역의 IrisService) */
export const CONNECTIONS = Symbol('iris-box.botConnections');
/** 봇 실행기 고르기 (RunnerChoice — bot.runner · bot.setRunner) */
export const RUNNER_CHOICE = Symbol('iris-box.botRunnerChoice');
