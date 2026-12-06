// NestJS 는 처리기가 던진 예외를 기본으로 { status: 'error', message } 객체로 바꿔 버린다.
// 우리는 오류의 종류(IrisBoxError 의 code)가 필요하므로 원래 오류를 그대로 전송 계층(PortServer)까지 올린다.
// 화면에 무엇을 보낼지는 PortServer 가 정한다.
import { Catch, type RpcExceptionFilter } from '@nestjs/common';
import { throwError, type Observable } from 'rxjs';

@Catch()
export class PassThroughFilter implements RpcExceptionFilter {
  catch(exception: unknown): Observable<never> {
    return throwError(() => exception);
  }
}
