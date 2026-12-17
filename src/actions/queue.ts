"use server";

import { Queue, Job } from 'bullmq';
import { addTask, getJobStatus, checkQueueHealth } from '@/lib/bullmq/queue-manager'; // Server Actions 直接调用队列管理器
import { QUEUE_NAMES } from '@/lib/bullmq/queue-names';
import { ServerActionResponse } from '@/types/actions';
import { TaskType, QueueHealthStatus } from '@/lib/bullmq/types';
import { withAuth } from '@/lib/auth-utils';
import { DOCUMENT_ACCESS_DENIED, ownsTaskPayloadResources, requireApiSession } from '@/lib/authz';

// 队列相关的 Server Action 都需要登录。入队任务的 userId 以会话为准，
// 且任务只能引用当前用户自己的文档 / 知识库。

/**
 * 检查队列健康状态（需要登录）
 * Server Action - 直接调用队列管理器
 */
export async function checkQueueHealthAction(): Promise<QueueHealthStatus> {
    if (!(await requireApiSession())) {
        return {
            status: 'unhealthy',
            timestamp: new Date().toISOString(),
            redis: { status: 'disconnected', details: '未登录', error: '未登录' },
            queues: {},
            performance: { totalJobs: 0, activeJobs: 0, completedJobs: 0, failedJobs: 0 },
        };
    }
    return await checkQueueHealth();
}

/**
 * 获取队列名称（需要登录）
 */
export const getQueueName = withAuth(async (): Promise<ServerActionResponse<typeof QUEUE_NAMES>> => {
    return { success: true, data: QUEUE_NAMES };
});

/**
 * 添加任务到队列（需要登录）
 * Server Action - 直接调用队列管理器
 */
export const addTaskAction = withAuth(async (
    session,
    taskType: TaskType,
    payload: any
): Promise<ServerActionResponse<{ jobId: string | null }>> => {
    try {
        // 任务只能引用当前用户自己的文档 / 知识库
        if (!(await ownsTaskPayloadResources(session.user.id, payload))) {
            return {
                success: false,
                error: DOCUMENT_ACCESS_DENIED,
                data: { jobId: null }
            };
        }

        // 用户身份以会话为准，不信任客户端传入的 userId
        const jobId = await addTask(taskType, { ...payload, userId: session.user.id });

        return {
            success: true,
            data: {
                jobId: jobId || null
            }
        };
    } catch (error: any) {
        console.error('添加任务失败:', error);
        return {
            success: false,
            error: error.message || '添加任务失败',
            data: { jobId: null }
        };
    }
});

/**
 * 获取任务状态（需要登录）
 * Server Action - 直接调用队列管理器
 */
export const getTaskStatusAction = withAuth(async (
    session,
    jobId: string
): Promise<ServerActionResponse<any>> => {
    try {
        const status = await getJobStatus(jobId);

        if (!status) {
            return {
                success: false,
                error: '任务不存在或无法获取状态'
            };
        }
        return {
            success: true,
            data: status
        };
    } catch (error: any) {
        console.error('获取任务状态失败:', error);
        return {
            success: false,
            error: error.message || '获取任务状态失败'
        };
    }
});
