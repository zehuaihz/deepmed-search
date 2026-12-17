'use client';

// 未被页面级 error.tsx 捕获的客户端异常（包括网络不稳定导致的 chunk 加载失败）
// 会落到这里。Next.js 默认只显示一句面向开发者的英文提示，这里给出可读的说明和重试入口。
// 注意：global-error 会替换整个根布局，因此必须自带 <html>/<body>，且不依赖
// 应用内的 Provider 与较重的 UI 组件（它们所在的 chunk 此时可能同样加载失败）。

import { useEffect } from 'react';

const isChunkLoadError = (message: string) =>
    /Loading chunk|ChunkLoadError|Importing a module script failed|error loading dynamically imported module/i.test(message);

export default function GlobalError({
    error,
    reset,
}: {
    error: Error & { digest?: string };
    reset: () => void;
}) {
    useEffect(() => {
        // 保留原始错误，便于在浏览器控制台排查
        console.error(error);
    }, [error]);

    const chunkFailed = isChunkLoadError(error?.message || '');

    return (
        <html lang="zh-CN">
            <body style={{ margin: 0, fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif' }}>
                <div
                    style={{
                        minHeight: '100vh',
                        display: 'flex',
                        flexDirection: 'column',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '12px',
                        padding: '24px',
                        textAlign: 'center',
                        color: '#0f172a',
                        backgroundColor: '#ffffff',
                    }}
                >
                    <h2 style={{ fontSize: '20px', fontWeight: 600, margin: 0 }}>
                        {chunkFailed ? '页面资源加载失败 / Failed to load page resources' : '页面出现错误 / Something went wrong'}
                    </h2>
                    <p style={{ fontSize: '14px', lineHeight: 1.6, color: '#64748b', maxWidth: '480px', margin: 0 }}>
                        {chunkFailed
                            ? '网络连接不稳定，页面脚本未能完整下载。请检查网络后重新加载。'
                            : '页面在运行时发生异常。请重新加载页面；如果问题持续存在，请联系管理员。'}
                    </p>
                    {chunkFailed && (
                        <p style={{ fontSize: '14px', lineHeight: 1.6, color: '#64748b', maxWidth: '480px', margin: 0 }}>
                            The network connection is unstable and the page scripts could not be downloaded completely.
                            Please check your connection and reload.
                        </p>
                    )}
                    <div style={{ display: 'flex', gap: '12px', marginTop: '8px' }}>
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            style={{
                                padding: '8px 20px',
                                borderRadius: '8px',
                                border: '1px solid #0891b2',
                                backgroundColor: '#0891b2',
                                color: '#ffffff',
                                fontSize: '14px',
                                fontWeight: 500,
                                cursor: 'pointer',
                            }}
                        >
                            重新加载 / Reload
                        </button>
                        {!chunkFailed && (
                            <button
                                type="button"
                                onClick={() => reset()}
                                style={{
                                    padding: '8px 20px',
                                    borderRadius: '8px',
                                    border: '1px solid #cbd5e1',
                                    backgroundColor: '#ffffff',
                                    color: '#0f172a',
                                    fontSize: '14px',
                                    fontWeight: 500,
                                    cursor: 'pointer',
                                }}
                            >
                                重试 / Try again
                            </button>
                        )}
                    </div>
                </div>
            </body>
        </html>
    );
}
