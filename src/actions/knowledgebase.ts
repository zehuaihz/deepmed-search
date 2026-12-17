'use server';

import { prisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';
import { withAuth } from '@/lib/auth-utils';
import { KB_ACCESS_DENIED, ownedKnowledgeBaseFilter, ownsKnowledgeBase } from '@/lib/authz';
import { ServerActionResponse } from '@/types/actions';
import { Prisma } from '@prisma/client'; // 导入 Prisma 类型
import { IKnowledgeBase, UpdateIKnowledgeBaseBasicParams, UpdateIKnowledgeAdvanceParams } from '@/types/knowledgebase';
import { APIResponse } from '@/types/api';

/**
 * 获取知识库列表（仅返回当前用户创建的知识库；需要登录）
 */
export const getKnowledgeBaseListAction = withAuth(async (session): Promise<ServerActionResponse<any>> => {
    try {
        const kbs = await prisma.knowledgeBase.findMany({
            where: ownedKnowledgeBaseFilter(session.user.id),
            orderBy: {
                created_at: 'desc'
            }
        });
        return {
            success: true,
            data: kbs
        };
    } catch (error) {
        console.error('Failed to get knowledge base list:', error);
        return {
            success: false,
            error: '获取知识库列表失败'
        };
    }
});

/**
 * 获取知识库详情
 * @param id 知识库ID
 * @returns 知识库详情数据
 */
export const getKnowledgeBaseDetailAction = withAuth(async (session, id: string) => {
    // 只能读取当前用户自己的知识库
    const kb = await prisma.knowledgeBase.findFirst({
        where: { id, created_by: session.user.id },
        include: {
            documents: true,
            tags: true,
        },
    });

    if (!kb) {
        return { success: false, error: KB_ACCESS_DENIED };
    }

    return { success: true, data: kb };
});

/**
 * 获取知识库列表
 * @param params 查询参数
 * @returns 知识库列表数据
 */
export const getKnowledgeListAction = withAuth(async (session, params?: { page?: number; pageSize?: number; keywords?: string }) => {
    const { page = 1, pageSize = 10, keywords } = params || {};
    const where: Prisma.KnowledgeBaseWhereInput = {
        ...ownedKnowledgeBaseFilter(session.user.id), // 仅当前用户的知识库
        ...(keywords ? {
            name: {
                contains: keywords,
            },
        } : {}),
    };

    const [total, items] = await Promise.all([
        prisma.knowledgeBase.count({ where }),
        prisma.knowledgeBase.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { created_at: 'desc' },
        }),
    ]);

    return { success: true, data: { total, items } };
});

// 添加自定义序列化函数
function serializeBigIntAction(obj: any): any {
    if (obj === null || obj === undefined) return obj;
    if (typeof obj === 'bigint') return obj.toString();
    if (Array.isArray(obj)) return obj.map(serializeBigIntAction);
    if (typeof obj === 'object') {
        const result: any = {};
        for (const key in obj) {
            result[key] = serializeBigIntAction(obj[key]);
        }
        return result;
    }
    return obj;
}

export const createKnowledgeBaseAction = withAuth(async (session, params: { name: string, description?: string }) => {
    try {
        const defaultSeparators = [] as string[];
        const knowledgeBase = await prisma.knowledgeBase.create({
            data: {
                name: params.name,
                description: params.description,
                created_at: new Date(),
                updated_at: new Date(),
                created_by: session.user.id,
                separators: defaultSeparators,
                split_by: "page"
            },
        });

        revalidatePath('/knowledgebase');
        return { success: true, data: serializeBigIntAction(knowledgeBase) };
    } catch (error) {
        console.error('创建知识库失败:', error);
        return { success: false, error: '创建知识库失败' };
    }
});



export const updateKnowledgeBaseAction = withAuth(async (
    session,
    id: string,
    basicParams?: UpdateIKnowledgeBaseBasicParams,
    advanceParams?: UpdateIKnowledgeAdvanceParams
): Promise<APIResponse<IKnowledgeBase>> => {
    // 1. 创建一个空的 data 对象，并明确其类型
    const updateData: Prisma.KnowledgeBaseUpdateInput = {};

    if (basicParams) {
        // 2. 检查每个参数，如果不为 undefined，则添加到 data 对象
        if (basicParams.name !== undefined) {
            updateData.name = basicParams.name;
        }
        if (basicParams.description !== undefined) {
            updateData.description = basicParams.description;
        }
        updateData.language = basicParams.language;  // language 已经有默认值 null
    }
    if (advanceParams) {
        // 对于 number 类型，需要检查是否为 null 或 undefined，0 是有效值
        if (advanceParams.chunk_size !== undefined && advanceParams.chunk_size !== null) {
            updateData.chunk_size = advanceParams.chunk_size;
        }
        if (advanceParams.chunk_overlap !== undefined && advanceParams.chunk_overlap !== null) {
            updateData.overlap_size = advanceParams.chunk_overlap; // 假设 schema 中字段名为 overlap_size
        }
        if (advanceParams.split_by !== undefined) {
            updateData.split_by = advanceParams.split_by; // 假设 schema 中字段名为 split_by_paragraph
        }
        if (advanceParams.separators !== undefined) {
            // 注意：Prisma 对数组类型的更新方式可能需要特定处理
            // 如果 schema 中 separator 是 String[]，这样可能可以
            // 如果是 Json 类型，可能需要 updateData.separator = separator as any 或 JSON.stringify(separator)
            updateData.separators = advanceParams.separators; // 假设 schema 中字段名为 separator
        }
        if (advanceParams.parser_config !== undefined) {
            updateData.parser_config = advanceParams.parser_config;
        }
        if (advanceParams.parser_id !== undefined) {
            updateData.parser_id = advanceParams.parser_id;
        }
    }
    // 添加 updated_at （虽然 Prisma 会自动处理，但显式设置可以）
    updateData.updated_at = new Date();

    // 只允许修改当前用户自己的知识库
    const ownerWhere: Prisma.KnowledgeBaseWhereInput = { id, ...ownedKnowledgeBaseFilter(session.user.id) };

    // 3. 检查 data 对象是否为空，避免不必要的更新
    if (Object.keys(updateData).length === 1 && updateData.updated_at) { // 只包含 updated_at 时不更新
        // 或者直接返回成功，因为没有实际内容要更新
        const currentKb = await prisma.knowledgeBase.findFirst({ where: ownerWhere });
        if (!currentKb) {
            return { success: false, error: KB_ACCESS_DENIED };
        }
        return { success: true, data: currentKb as IKnowledgeBase }; // 返回当前数据
    }
    if (Object.keys(updateData).length === 0) { // 如果完全没有更新字段
        const currentKb = await prisma.knowledgeBase.findFirst({ where: ownerWhere });
        if (!currentKb) {
            return { success: false, error: KB_ACCESS_DENIED };
        }
        return { success: true, data: currentKb as IKnowledgeBase };
    }
    // 4. 使用构建好的 data 对象进行更新（where 带归属条件，避免改到他人的知识库）
    const updateResult = await prisma.knowledgeBase.updateMany({
        where: ownerWhere,
        data: updateData, // 使用动态构建的 data 对象
    });
    if (updateResult.count === 0) {
        return { success: false, error: KB_ACCESS_DENIED };
    }
    const knowledgeBase = await prisma.knowledgeBase.findUnique({ where: { id } });

    revalidatePath('/knowledgebase'); // 可能需要更具体的路径如 /knowledgebase/[id]
    return { success: true, data: serializeBigIntAction(knowledgeBase) as IKnowledgeBase }; // 确保序列化和类型转换
});

export const deleteKnowledgeBaseAction = withAuth(async (session, id: string) => {
    // 只能删除当前用户自己的知识库
    if (!(await ownsKnowledgeBase(id, session.user.id))) {
        return { success: false, error: KB_ACCESS_DENIED };
    }
    // 先删 Chunk
    await prisma.chunk.deleteMany({
        where: {
            document: {
                knowledgeBaseId: id
            }
        }
    });
    // 再删 Document
    await prisma.document.deleteMany({
        where: { knowledgeBaseId: id }
    });
    // 删除知识库下的标签（标签外键关联知识库，不删除会导致删除失败）
    await prisma.tag.deleteMany({
        where: { knowledgeBaseId: id }
    });
    // 解除对话与该知识库的关联（对话保留，只是不再绑定知识库）
    await prisma.dialog.updateMany({
        where: { knowledgeBaseId: id },
        data: { knowledgeBaseId: null }
    });
    // 最后删知识库
    await prisma.knowledgeBase.delete({
        where: { id },
    });
    revalidatePath('/knowledgebase');
    return { success: true };
});

export const getKnowledgeBaseAction = withAuth(async (session, id: string) => {
    // 仅查询知识库本体字段：前端（设置表单、搜索页等）只使用 KB 自身的配置，
    // 从不使用 documents / tags 关联数据。全量 include 会让 payload 随文档数线性膨胀，
    // 是知识库设置页加载慢的直接原因。
    const knowledgeBase = await prisma.knowledgeBase.findFirst({
        where: { id, created_by: session.user.id },
    });

    if (!knowledgeBase) {
        return { success: false, error: KB_ACCESS_DENIED };
    }

    return { success: true, data: serializeBigIntAction(knowledgeBase) };
});

export const listKnowledgeBasesAction = withAuth(async (session, params?: {
    keyword?: string;
    page?: number;
    pageSize?: number;
    tags?: string[];
}) => {
    const { keyword, page = 1, pageSize = 10, tags } = params || {};
    const where: Prisma.KnowledgeBaseWhereInput = {
        ...ownedKnowledgeBaseFilter(session.user.id), // 仅当前用户创建的知识库
        visible: true // 默认只查询可见的知识库
    };

    if (keyword) {
        where.name = {
            contains: keyword,
            mode: 'insensitive'
        };
    }

    if (tags && tags.length > 0) {
        where.tags = {
            some: {
                name: {
                    in: tags
                }
            }
        };
    }

    // 列表瘦身：只查卡片/侧边栏需要的字段。
    // 1) 去掉 documents/tags include —— 前端只用 doc_num 字段，关联查询会让
    //    响应体随文档总数线性膨胀（每个文档的 id 都会传一遍），是列表慢的主因；
    // 2) 排除 parser_config 等大 JSON 字段 —— 设置表单的数据来自 getKnowledgeBaseAction，
    //    列表项从不使用它们。
    const listItemSelect = Prisma.validator<Prisma.KnowledgeBaseSelect>()({
        id: true,
        name: true,
        description: true,
        avatar: true,
        chunk_num: true,
        doc_num: true,
        token_num: true,
        parser_id: true,
        permission: true,
        similarity_threshold: true,
        vector_similarity_weight: true,
        embd_id: true,
        language: true,
        operator_permission: true,
        visible: true,
        status: true,
        tenant_id: true,
        created_at: true,
        updated_at: true,
        created_by: true,
        chunk_size: true,
        overlap_size: true,
        split_by: true,
        separators: true,
    });

    const [total, items] = await Promise.all([
        prisma.knowledgeBase.count({ where }),
        prisma.knowledgeBase.findMany({
            where,
            skip: (page - 1) * pageSize,
            take: pageSize,
            orderBy: { created_at: 'desc' },
            select: listItemSelect,
        }),
    ]);

    return {
        success: true,
        data: {
            items: serializeBigIntAction(items),
            total,
            page,
            pageSize
        }
    };
});

export const listTagAction = withAuth(async (session, knowledgeBaseId: string) => {
        const tags = await prisma.tag.findMany({
            where: {
                knowledgeBaseId,
                knowledgeBase: ownedKnowledgeBaseFilter(session.user.id),
            },
            include: {
                _count: {
                    select: {
                        documents: true,
                    },
                },
            },
            orderBy: {
                createdAt: 'desc',
            },
        });

        return {
            success: true,
            data: tags.map(tag => [tag.name, tag._count.documents] as [string, number]),
        };
});

export const listTagByKnowledgeIdsAction = withAuth(async (session, knowledgeBaseIds: string) => {
        const ids = knowledgeBaseIds.split(',');
        const tags = await prisma.tag.findMany({
            where: {
                knowledgeBaseId: {
                    in: ids,
                },
                knowledgeBase: ownedKnowledgeBaseFilter(session.user.id),
            },
            include: {
                _count: {
                    select: {
                        documents: true,
                    },
                },
            },
            orderBy: {
                createdAt: 'desc',
            },
        });

        return {
            success: true,
            data: tags.map(tag => [tag.name, tag._count.documents] as [string, number]),
        };
});

export const removeTagAction = withAuth(async (session, knowledgeBaseId: string, tagIds: string[]) => {
    await prisma.tag.deleteMany({
        where: {
            knowledgeBaseId,
            knowledgeBase: ownedKnowledgeBaseFilter(session.user.id),
            id: {
                in: tagIds,
            },
        },
    });

    revalidatePath('/knowledgebase');
    return { success: true };
});

export const renameTagAction = withAuth(async (session, knowledgeBaseId: string, params: { oldName: string; newName: string }) => {
    // 只能修改当前用户自己知识库下的标签
    if (!(await ownsKnowledgeBase(knowledgeBaseId, session.user.id))) {
        return { success: false, error: KB_ACCESS_DENIED };
    }
    const tag = await prisma.tag.update({
        where: {
            id: params.oldName,
        },
        data: {
            name: params.newName,
        },
    });

    revalidatePath('/knowledgebase');
    return { success: true, data: tag };
});

/**
 * 获取知识图谱数据
 * @param knowledgeBaseId 知识库ID
 * @returns 知识图谱数据
 */
export const getKnowledgeGraphAction = withAuth(async (session, knowledgeBaseId: string) => {
        const documents = await prisma.document.findMany({
            where: {
                knowledgeBaseId,
                knowledgeBase: ownedKnowledgeBaseFilter(session.user.id),
            },
            select: {
                id: true,
                name: true,
                tags: true,
            },
        });

        const nodes = documents.map(doc => ({
            id: doc.id,
            name: doc.name,
            type: 'document',
        }));

        const edges = documents.flatMap(doc =>
            doc.tags.map(tag => ({
                source: doc.id,
                target: tag.id,
                type: 'has_tag',
            }))
        );

        return {
            success: true,
            data: {
                nodes,
                edges,
                graph: {},
                mind_map: {},
            },
        };
});

// 不可见知识库（visible = false）只用于开发工具页的上传测试。
// 知识库按用户隔离，所以“不可见知识库”也只在当前用户自己创建的范围内查找 / 创建，
// 不再使用全局共享的 created_by = 'system' 记录。

async function findInvisibleKnowledgeBasesOfUser(userId: string) {
    return prisma.knowledgeBase.findMany({
        where: {
            visible: false,
            created_by: userId,
        },
        include: {
            documents: true,
        },
        orderBy: {
            created_at: 'asc',
        },
    });
}

async function createInvisibleKnowledgeBaseForUser(userId: string) {
    return prisma.knowledgeBase.create({
        data: {
            name: '不可见测试知识库',
            description: '这是一个不可见的测试知识库，用于测试知识库可见性功能',
            visible: false,
            created_at: new Date(),
            created_by: userId,
            updated_at: new Date(),
            similarity_threshold: 0.7,
            vector_similarity_weight: 0.5,
            status: 'active',
            parser_config: {},
            doc_num: 0,
            chunk_num: 0,
            token_num: 0,
            operator_permission: 0
        }
    });
}

/**
 * 获取当前用户的不可见知识库（需要登录）
 * 如果不存在，则创建一个
 * @returns 不可见知识库信息
 */
export const getInvisibleKnowledgeBase = withAuth(async (session): Promise<ServerActionResponse<any>> => {
    try {
        const invisibleKnowledgeBases = await findInvisibleKnowledgeBasesOfUser(session.user.id);

        // 如果找到不可见知识库，返回第一个
        if (invisibleKnowledgeBases.length > 0) {
            return {
                success: true,
                data: invisibleKnowledgeBases[0]
            };
        }

        // 如果没有找到不可见知识库，创建一个
        console.log('当前用户没有不可见知识库，正在创建一个...');
        const knowledgeBase = await createInvisibleKnowledgeBaseForUser(session.user.id);

        return {
            success: true,
            data: knowledgeBase
        };
    } catch (error) {
        console.error('获取不可见知识库失败:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : '获取不可见知识库失败'
        };
    }
});

/**
 * 获取当前用户的所有不可见知识库（需要登录）
 * @returns 所有不可见知识库列表
 */
export const getAllInvisibleKnowledgeBases = withAuth(async (session): Promise<ServerActionResponse<any>> => {
    try {
        const invisibleKnowledgeBases = await findInvisibleKnowledgeBasesOfUser(session.user.id);

        return {
            success: true,
            data: invisibleKnowledgeBases
        };
    } catch (error) {
        console.error('获取所有不可见知识库失败:', error);
        return {
            success: false,
            error: error instanceof Error ? error.message : '获取所有不可见知识库失败'
        };
    }
});

/**
 * 获取当前用户的不可见知识库（需要登录）
 * 如果不存在，则创建一个
 * @returns 不可见知识库信息
 */
export const getInvisibleKnowledgeBaseAction = getInvisibleKnowledgeBase;

/**
 * 获取当前用户的所有不可见知识库（需要登录）
 * @returns 所有不可见知识库列表
 */
export const getAllInvisibleKnowledgeBasesAction = getAllInvisibleKnowledgeBases;

interface SimpleKnowledgeBase {
    id: string;
    name: string;
}

/**
 * Fetches a list of knowledge bases accessible by the current user.
 */
export const getUserKnowledgeBasesAction = withAuth(async (
    session
): Promise<APIResponse<SimpleKnowledgeBase[]>> => {
    try {
        // This query assumes KBs are primarily associated via `created_by`.
        // Adjust the `where` clause based on your multi-tenancy or permission model if needed.
        const knowledgeBases = await prisma.knowledgeBase.findMany({
            where: {
                created_by: session.user.id // Simple check: user created the KB
                // OR potentially check tenant membership if using tenants:
                // tenant_id: session.user.tenantId
            },
            select: {
                id: true,
                name: true,
            },
            orderBy: {
                name: 'asc',
            },
        });

        return { success: true, data: knowledgeBases };
    } catch (error) {
        console.error("Failed to fetch user knowledge bases:", error);
        return { success: false, error: "无法加载知识库列表。" };
    }
}); 