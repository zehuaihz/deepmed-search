// src/app/api/research/stream/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { createNewRedisClient } from '@/lib/redis-client';
import { getTokenTrackerState, getActionTrackerState, getCompletedResult, TrackerEvent } from '@/lib/deep-research/tracker-store'; // 导入 TrackerEvent
import type { Redis } from 'ioredis';
import { TokenUsage } from '@/lib/deep-research/types';
import { ActionState } from '@/lib/deep-research/utils/action-tracker';
import { getTaskOwner } from '@/lib/deep-research/tracker-store';
import { forbiddenResponse, requireApiSession, unauthorizedResponse } from '@/lib/authz';

export async function GET(req: NextRequest) {
    const taskId = req.nextUrl.searchParams.get('taskId');
    if (!taskId) {
        return new NextResponse('Missing taskId parameter', { status: 400 });
    }

    // 需要登录，且只能订阅当前用户自己发起的研究任务
    const session = await requireApiSession();
    if (!session) {
        return unauthorizedResponse();
    }
    const owner = await getTaskOwner(taskId);
    if (owner !== session.user.id) {
        return forbiddenResponse('研究任务不存在或无权访问');
    }

    // 创建新的 Redis 客户端用于订阅
    const redis = createNewRedisClient();
    const subscriber = redis.duplicate();

    // 修改通道名以匹配实际的键名格式
    const channel = `tracker:action:${taskId}`;

    // 设置响应头
    const headers = new Headers();
    headers.set('Content-Type', 'text/event-stream');
    headers.set('Cache-Control', 'no-cache');
    headers.set('Connection', 'keep-alive');

    let heartbeatTimer: any = null;
    const stream = new ReadableStream({
        async start(controller) {
            console.log(`[SSE ${taskId}] Attempting to create Redis subscriber...`);

            // 任务已完成的场景（客户端断线重连/页面刷新）：立即回放 result + complete 并结束，
            // 否则 pub/sub 事件早已消费完毕，前端会永远停留在"正在深度思考中"。
            try {
                const completed = await getCompletedResult(taskId) as { completed?: boolean; result?: unknown } | null;
                if (completed && completed.completed) {
                    console.log(`[SSE ${taskId}] Task already completed, replaying result and complete events.`);
                    controller.enqueue(new TextEncoder().encode(`event: result\ndata: ${JSON.stringify(completed.result)}\n\n`));
                    controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ complete: '研究完成' })}\n\n`));
                    controller.close();
                    return;
                }
            } catch (replayError) {
                console.error(`[SSE ${taskId}] Error replaying completed result:`, replayError);
                // 回放失败时继续走正常订阅流程
            }

            try {
                // 订阅 Redis 通道
                await subscriber.subscribe(channel);
                console.log(`[SSE ${taskId}] Subscribed to Redis channel: ${channel}`);

                // 立即获取并发送当前状态
                try {
                    const [tokenState, actionState] = await Promise.all([
                        getTokenTrackerState(taskId),
                        getActionTrackerState(taskId)
                    ]);

                    // 发送 token 状态
                    if (tokenState) {
                        controller.enqueue(new TextEncoder().encode(`event: tokenState\ndata: ${JSON.stringify(tokenState)}\n\n`));
                    }

                    // 发送 action 状态
                    if (actionState) {
                        controller.enqueue(new TextEncoder().encode(`event: actionState\ndata: ${JSON.stringify(actionState)}\n\n`));
                    }
                } catch (stateError) {
                    console.error(`[SSE ${taskId}] Error fetching initial states:`, stateError);
                }

                // 初始 ping 与重连建议
                controller.enqueue(new TextEncoder().encode(`retry: 5000\n\n`));
                controller.enqueue(new TextEncoder().encode(`: ping ${Date.now()}\n\n`));

                // 心跳，保持连接
                heartbeatTimer = setInterval(() => {
                    try {
                        controller.enqueue(new TextEncoder().encode(`: ping ${Date.now()}\n\n`));
                    } catch (hbErr) {
                        console.warn(`[SSE ${taskId}] Heartbeat failed`, hbErr);
                        if (heartbeatTimer) {
                            clearInterval(heartbeatTimer);
                            heartbeatTimer = null;
                        }
                        // 不要在这里关闭 controller，因为它可能已经关闭了
                        // controller.close();
                    }
                }, 15000);

                // 监听 Redis 消息
                subscriber.on('message', async (ch, message) => {
                    if (ch === channel) {
                        try {
                            const event: TrackerEvent = JSON.parse(message);
                            // 只打印事件类型与长度，避免巨型 result payload（可达数十万字符）刷屏日志
                            console.log(`[SSE ${taskId}] Received ${event.type} event on channel ${channel} (${message.length} chars)`);

                            // 处理事件
                            let originalEventData = '';
                            let shouldCloseController = false;

                            switch (event.type) {
                                case 'think':
                                    originalEventData = `data: ${JSON.stringify({ think: event.payload })}\n\n`;
                                    break;
                                case 'error':
                                    originalEventData = `data: ${JSON.stringify({ error: event.payload })}\n\n`;
                                    break;
                                case 'complete':
                                    originalEventData = `data: ${JSON.stringify({ complete: event.payload })}\n\n`;
                                    shouldCloseController = true;
                                    break;
                                case 'result':
                                    originalEventData = `event: result\ndata: ${event.payload}\n\n`;
                                    console.log(`[SSE ${taskId}] Sending result event (${String(event.payload).length} chars)`);
                                    break;
                                case 'questionEvaluation':
                                    originalEventData = `event: questionEvaluation\ndata: ${event.payload}\n\n`;
                                    console.log(`[SSE ${taskId}] Sending question evaluation event:`, event.payload);
                                    break;
                                case 'searchQuery':
                                    originalEventData = `event: searchQuery\ndata: ${event.payload}\n\n`;
                                    console.log(`[SSE ${taskId}] Sending search query event:`, event.payload);
                                    break;
                                case 'visitUrl':
                                    originalEventData = `event: visitUrl\ndata: ${event.payload}\n\n`;
                                    console.log(`[SSE ${taskId}] Sending visit URL event:`, event.payload);
                                    break;
                                case 'readContent':
                                    originalEventData = `event: readContent\ndata: ${event.payload}\n\n`;
                                    console.log(`[SSE ${taskId}] Sending read content event:`, event.payload);
                                    break;
                                default:
                                    console.warn(`[SSE ${taskId}] Received unknown event type:`, event.type);
                            }

                            // 发送事件数据
                            if (originalEventData) {
                                controller.enqueue(new TextEncoder().encode(originalEventData));
                            }

                            // 获取并发送最新状态
                            try {
                                const [tokenState, actionState] = await Promise.all([
                                    getTokenTrackerState(taskId),
                                    getActionTrackerState(taskId)
                                ]);

                                if (tokenState) {
                                    const tokenStateData = `event: tokenState\ndata: ${JSON.stringify(tokenState)}\n\n`;
                                    controller.enqueue(new TextEncoder().encode(tokenStateData));
                                }

                                if (actionState) {
                                    const actionStateData = `event: actionState\ndata: ${JSON.stringify(actionState)}\n\n`;
                                    controller.enqueue(new TextEncoder().encode(actionStateData));
                                }
                            } catch (stateError) {
                                console.error(`[SSE ${taskId}] Error fetching states after event:`, stateError);
                            }

                            // 如果需要关闭控制器，在发送完所有数据后关闭
                            if (shouldCloseController) {
                                // 先清理心跳定时器，避免在 controller 关闭后继续发送
                                if (heartbeatTimer) {
                                    clearInterval(heartbeatTimer);
                                    heartbeatTimer = null;
                                }
                                controller.close();
                                console.log(`[SSE ${taskId}] Task completed, closing SSE stream.`);
                                return;
                            }
                        } catch (error) {
                            console.error(`[SSE ${taskId}] Error processing message:`, error);
                        }
                    }
                });

                // 错误处理
                subscriber.on('error', (error) => {
                    console.error(`[SSE ${taskId}] Redis subscriber error:`, error);
                    if (heartbeatTimer) {
                        clearInterval(heartbeatTimer);
                        heartbeatTimer = null;
                    }
                    controller.close();
                });

            } catch (error) {
                console.error(`[SSE ${taskId}] Error setting up Redis subscriber:`, error);
                if (heartbeatTimer) {
                    clearInterval(heartbeatTimer);
                    heartbeatTimer = null;
                }
                controller.close();
            }
        },
        cancel() {
            console.log(`[SSE ${taskId}] Stream cancelled, cleaning up...`);
            if (heartbeatTimer) {
                clearInterval(heartbeatTimer);
                heartbeatTimer = null;
            }
            subscriber.unsubscribe(channel).catch(console.error);
            subscriber.quit().catch(console.error);
            redis.quit().catch(console.error);
        }
    });

    return new NextResponse(stream, { headers });
}

