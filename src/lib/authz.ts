import { prisma } from '@/lib/prisma';
import { Prisma } from '@prisma/client';
import { auth } from '@/lib/auth';
import type { Session } from 'next-auth';
import { NextResponse } from 'next/server';

/**
 * 资源归属校验（按用户隔离知识库）
 *
 * - 知识库通过 `created_by` 归属于创建者；
 * - 文档、分块、标签、上传文件都经由所属知识库判定归属；
 * - 统一返回“不存在或无权访问”，不向调用方泄露资源是否真实存在。
 */

export const KB_ACCESS_DENIED = '知识库不存在或无权访问';
export const DOCUMENT_ACCESS_DENIED = '文档不存在或无权访问';
export const CHUNK_ACCESS_DENIED = '分块不存在或无权访问';
export const FILE_ACCESS_DENIED = '文件不存在或无权访问';

// ---------- 知识库 ----------

export function getOwnedKnowledgeBase(kbId: string, userId: string): Promise<Prisma.KnowledgeBaseGetPayload<Record<string, never>> | null>;
export function getOwnedKnowledgeBase<S extends Prisma.KnowledgeBaseSelect>(
    kbId: string,
    userId: string,
    select: S
): Promise<Prisma.KnowledgeBaseGetPayload<{ select: S }> | null>;
export async function getOwnedKnowledgeBase(
    kbId: string,
    userId: string,
    select?: Prisma.KnowledgeBaseSelect
): Promise<unknown> {
    if (!kbId || !userId) return null;
    return prisma.knowledgeBase.findFirst({
        where: { id: kbId, created_by: userId },
        ...(select ? { select } : {}),
    });
}

/** 当前用户是否拥有该知识库 */
export async function ownsKnowledgeBase(kbId: string, userId: string): Promise<boolean> {
    return !!(await getOwnedKnowledgeBase(kbId, userId, { id: true }));
}

/** 知识库的 Prisma 过滤条件（仅限当前用户拥有的知识库），用于关联查询 */
export const ownedKnowledgeBaseFilter = (userId: string): Prisma.KnowledgeBaseWhereInput => ({
    created_by: userId,
});

// ---------- 文档 ----------

export function getOwnedDocument(documentId: string, userId: string): Promise<Prisma.DocumentGetPayload<Record<string, never>> | null>;
export function getOwnedDocument<S extends Prisma.DocumentSelect>(
    documentId: string,
    userId: string,
    select: S
): Promise<Prisma.DocumentGetPayload<{ select: S }> | null>;
export async function getOwnedDocument(
    documentId: string,
    userId: string,
    select?: Prisma.DocumentSelect
): Promise<unknown> {
    if (!documentId || !userId) return null;
    return prisma.document.findFirst({
        where: { id: documentId, knowledgeBase: ownedKnowledgeBaseFilter(userId) },
        ...(select ? { select } : {}),
    });
}

// ---------- 分块 ----------

export function getOwnedChunk(chunkId: string, userId: string): Promise<Prisma.ChunkGetPayload<Record<string, never>> | null>;
export function getOwnedChunk<S extends Prisma.ChunkSelect>(
    chunkId: string,
    userId: string,
    select: S
): Promise<Prisma.ChunkGetPayload<{ select: S }> | null>;
export async function getOwnedChunk(
    chunkId: string,
    userId: string,
    select?: Prisma.ChunkSelect
): Promise<unknown> {
    if (!chunkId || !userId) return null;
    return prisma.chunk.findFirst({
        where: { id: chunkId, knowledgeBase: ownedKnowledgeBaseFilter(userId) },
        ...(select ? { select } : {}),
    });
}

// ---------- 上传文件 ----------

/**
 * 上传文件的归属：记录由当前用户创建，或关联文档所属知识库属于当前用户
 * （历史数据的 created_by 为 'system'，只能通过关联文档判断）。
 */
export async function ownsUploadFile(fileId: string, userId: string): Promise<boolean> {
    if (!fileId || !userId) return false;
    const file = await prisma.uploadFile.findFirst({
        where: {
            id: fileId,
            OR: [
                { created_by: userId },
                { document: { knowledgeBase: ownedKnowledgeBaseFilter(userId) } },
            ],
        },
        select: { id: true },
    });
    return !!file;
}

// ---------- 对象存储中的文件 ----------

/**
 * 当前用户是否可以访问对象存储中的某个对象：
 * - 该对象是当前用户上传的文件（或其文档关联的文件）；或
 * - 该对象是当前用户某个文档的解析结果（documents/<documentId>/markdown.md）。
 */
export async function canAccessStoredObject(bucketName: string, objectName: string, userId: string): Promise<boolean> {
    if (!bucketName || !objectName || !userId) return false;

    const uploadFile = await prisma.uploadFile.findFirst({
        where: {
            location: `${bucketName}/${objectName}`,
            OR: [
                { created_by: userId },
                { document: { knowledgeBase: ownedKnowledgeBaseFilter(userId) } },
            ],
        },
        select: { id: true },
    });
    if (uploadFile) return true;

    const markdownMatch = /^documents\/([^/]+)\/markdown\.md$/.exec(objectName);
    if (markdownMatch) {
        const document = await getOwnedDocument(markdownMatch[1], userId, { id: true });
        if (document) return true;
    }

    return false;
}

// ---------- 队列任务 ----------

/**
 * 入队任务只能引用当前用户自己的文档 / 知识库。
 * 任务载荷中的 userId 会被强制替换为当前登录用户（见调用处）。
 */
export async function ownsTaskPayloadResources(userId: string, payload: unknown): Promise<boolean> {
    if (!payload || typeof payload !== 'object') return true;
    const data = payload as Record<string, unknown>;
    if (typeof data.documentId === 'string' && data.documentId) {
        const doc = await getOwnedDocument(data.documentId, userId, { id: true });
        if (!doc) return false;
    }
    if (typeof data.kbId === 'string' && data.kbId) {
        const kb = await getOwnedKnowledgeBase(data.kbId, userId, { id: true });
        if (!kb) return false;
    }
    return true;
}

// ---------- API 路由的登录校验 ----------

/** 返回已登录的会话；未登录返回 null */
export async function requireApiSession(): Promise<Session | null> {
    const session = await auth();
    return session?.user?.id ? session : null;
}

export function unauthorizedResponse(message: string = '未登录') {
    return NextResponse.json({ success: false, error: message }, { status: 401 });
}

export function forbiddenResponse(message: string = '无权访问') {
    return NextResponse.json({ success: false, error: message }, { status: 403 });
}
