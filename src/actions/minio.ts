'use server';

import { getMinioServerStatus, MinioServerStatus, getPresignedUrl, getMinioClient } from '@/lib/minio';
import { ServerActionResponse } from '@/types/actions';
import { withAuth } from '@/lib/auth-utils';
import { FILE_ACCESS_DENIED, canAccessStoredObject } from '@/lib/authz';

/**
 * 获取 MinIO 服务器状态（需要登录）
 * @returns Promise<ServerActionResponse<MinioServerStatus>> 服务器状态
 */
export const getMinioStatusAction = withAuth(async (): Promise<ServerActionResponse<MinioServerStatus>> => {
    try {
        const status = await getMinioServerStatus();
        return {
            success: true,
            data: status
        };
    } catch (error) {
        console.error('获取 MinIO 状态失败:', error);
        return {
            success: false,
            error: '获取 MinIO 状态失败',
            details: (error as Error).message
        };
    }
});

// 说明：原先的 removeBucketAction 可以删除整个存储桶（所有用户的文件），且没有任何调用方，
// 已移除。如需管理存储桶，请通过运维工具而不是对用户开放的接口。

/**
 * 获取文件访问URL的Server Action（需要登录，且只能获取当前用户自己的文件的链接）
 */
export const getFileUrlAction = withAuth(async (
    session,
    bucketName: string,
    objectName: string
): Promise<ServerActionResponse<string>> => {
    try {
        // 预签名链接等同于文件访问权限：只允许为当前用户上传的文件、或其文档的解析结果生成
        if (!(await canAccessStoredObject(bucketName, objectName, session.user.id))) {
            return { success: false, error: FILE_ACCESS_DENIED };
        }

        const url = await getPresignedUrl({
            bucketName,
            objectName,
            download: true
        });
        return { success: true, data: url };
    } catch (error) {
        console.error('获取文件URL失败:', error);
        return { success: false, error: '获取文件URL失败' };
    }
});
