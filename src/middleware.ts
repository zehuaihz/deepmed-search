import { NextResponse, type NextRequest } from 'next/server';
import { getToken } from 'next-auth/jwt';

// 需要认证的路由
const protectedRoutes = [
    '/knowledgebase',
    '/chat',
    '/search',
    '/research',
    '/chunks',
    '/settings'
];

// 公开路由
const publicRoutes = [
    '/',
    '/login',
    '/register',
    '/api/auth',
];

// 路由匹配：'/' 必须精确匹配，其余按"等于或以其 + '/' 开头"匹配。
// 之前统一用 pathname.startsWith(route)，而 '/' 是所有路径的前缀，
// 导致所有路径都被判定为公开路由，受保护路由从未被重定向到登录页。
const matchesRoute = (pathname: string, route: string) =>
    route === '/' ? pathname === '/' : pathname === route || pathname.startsWith(`${route}/`);

export async function middleware(request: NextRequest) {
    const token = await getToken({
        req: request,
        secret: process.env.NEXTAUTH_SECRET
    });

    const pathname = request.nextUrl.pathname;

    // 检查是否是公开路由
    const isPublicRoute = publicRoutes.some(route => matchesRoute(pathname, route));

    // 检查是否是受保护的路由
    const isProtectedRoute = protectedRoutes.some(route => matchesRoute(pathname, route));

    // 认证接口与根路径始终公开
    if (pathname === '/' || matchesRoute(pathname, '/api/auth')) {
        return NextResponse.next();
    }

    // 如果已登录且访问登录或注册页，重定向到知识库
    if (token && (pathname === '/login' || pathname === '/register')) {
        return NextResponse.redirect(new URL('/knowledgebase', request.url));
    }

    // 如果是公开路由，直接放行
    if (isPublicRoute) {
        return NextResponse.next();
    }

    // 如果是受保护的路由且未登录，重定向到登录页（保留查询参数，便于登录后回到原页面）
    if (isProtectedRoute && !token) {
        const loginUrl = new URL('/login', request.url);
        loginUrl.searchParams.set('callbackUrl', pathname + request.nextUrl.search);
        return NextResponse.redirect(loginUrl);
    }

    return NextResponse.next();
}

// 配置中间件匹配的路由
export const config = {
    matcher: [
        // 匹配所有需要保护的路由
        '/knowledgebase/:path*',
        '/chat/:path*',
        '/research/:path*',
        '/search/:path*',
        '/settings/:path*',
        '/chunks/:path*',
        // 匹配认证相关页面
        '/login',
        '/register',
        // 匹配根路径
        '/',
    ]
}; 