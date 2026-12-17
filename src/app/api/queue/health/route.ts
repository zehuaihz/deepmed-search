/**
 * 队列服务 API - 健康检查
 * GET /api/queue/health
 */
import { NextRequest, NextResponse } from 'next/server';
import { checkQueueHealth } from '@/lib/bullmq/queue-manager';
import { requireApiSession, unauthorizedResponse } from '@/lib/authz';

export async function GET() {
  try {
    // 需要登录（浏览器内同源请求会自动携带会话 Cookie）
    if (!(await requireApiSession())) {
      return unauthorizedResponse();
    }

    const health = await checkQueueHealth();

    return NextResponse.json({
      success: true,
      data: health,
    });
  } catch (error) {
    console.error('[Queue API] 健康检查失败:', error);
    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : '健康检查失败',
      },
      { status: 500 }
    );
  }
}

