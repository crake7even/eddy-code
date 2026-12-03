import { log, type ApprovalHandler, type ApprovalRequest, type ApprovalResponse } from '@eddy-code/sdk';

import { adaptApprovalRequest } from './adapter';
import type { ApprovalController } from './controller';

export function createApprovalRequestHandler(
  controller: ApprovalController,
  onResponse?: (request: ApprovalRequest, response: ApprovalResponse) => void,
  onRequest?: (request: ApprovalRequest) => void,
): ApprovalHandler {
  return async (event): Promise<ApprovalResponse> => {
    // Only ids and outcomes are logged — never the command or paths being approved.
    const ids = { toolName: event.toolName, toolCallId: event.toolCallId };
    const startedAt = Date.now();
    log.info('approval requested', { ...ids, queued: controller.hasPending() });
    onRequest?.(event);
    try {
      const response = await controller.show(adaptApprovalRequest(event));
      log.info('approval resolved', {
        ...ids,
        decision: response.decision,
        waitedMs: Date.now() - startedAt,
      });
      onResponse?.(event, response);
      return response;
    } catch (error) {
      log.error('approval handler failed', { ...ids, error });
      const response: ApprovalResponse = {
        decision: 'cancelled',
        feedback: 'approval handler failed',
      };
      onResponse?.(event, response);
      return response;
    }
  };
}
