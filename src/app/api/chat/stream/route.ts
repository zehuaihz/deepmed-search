// File: app/api/chat/stream/route.ts
import { NextRequest, NextResponse } from 'next/server';
import { getChatMessageStream } from '@/actions/chat-message';
import { requireApiSession, unauthorizedResponse } from '@/lib/authz';

export async function GET() {
    return new Response('Method not allowed', { status: 405 });
}

export async function POST(req: NextRequest) {
    try {
        // 需要登录；用户身份以会话为准，不使用请求体中的 userId
        const session = await requireApiSession();
        if (!session?.user?.id) {
            return unauthorizedResponse();
        }

        const { dialogId, content, knowledgeBaseId, isReason = false } = await req.json();

        if (!dialogId || !content) {
            return new Response(JSON.stringify({ error: 'Missing required parameters' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' }
            });
        }

        // 参数顺序为 (dialogId, content, userId, isReason, isUsingKB)：
        // 原实现把 knowledgeBaseId 传给了布尔参数 isReason，这里改为按是否存在知识库计算 isUsingKB
        const isUsingKB = Boolean(knowledgeBaseId);
        const stream = await getChatMessageStream(dialogId, content, session.user.id, Boolean(isReason), isUsingKB);

        return new NextResponse(stream, {
            headers: {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache, no-transform',
                'Connection': 'keep-alive',
                'X-Accel-Buffering': 'no'
            },
        });

    } catch (error) {
        console.error('API Route POST handler error:', error);
        return NextResponse.json(
            { error: '服务器内部错误: ' + (error instanceof Error ? error.message : String(error)) },
            { status: 500 }
        );
    }
}