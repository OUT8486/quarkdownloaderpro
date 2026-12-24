import type {
    CapacityData,
    DownloadUrlData,
    QrCookieData,
    QrQueryData,
    QrTokenData,
    QuarkResponse,
    RawFileItem,
    ShareFileNode,
    ShareTokenData,
    TaskResponse,
} from '../types/quark';
import { extractSharePasscode } from '../utils';
import http from './http';

interface ShareDetailData {
    list: RawFileItem[];
    // 1 表示当前登录账号就是分享创建者；自建分享不能再次转存，只能直接取直链
    is_owner?: number | boolean;
}

interface SaveFilesData {
    task_id: string;
}

interface LogoutData {
    ok: boolean;
    logged_out: boolean;
    message: string;
    logout_request_error?: string;
    verify_error?: string;
    verify?: { endpoint?: string; status_code?: number; code?: string | number; message?: string; nickname?: string };
}

export const quarkApi = {
    // 扫码登录
    getQrToken: async () => {
        const { data } = await http.get<QuarkResponse<QrTokenData>>('/qrlogin/token');
        return data;
    },

    queryQrStatus: async (token: string) => {
        const { data } = await http.get<QuarkResponse<QrQueryData>>(`/qrlogin/query?token=${encodeURIComponent(token)}`);
        return data;
    },

    getQrCookie: async (st: string) => {
        const { data } = await http.get<QrCookieData>(`/qrlogin/cookie?service_ticket=${encodeURIComponent(st)}`);
        return data;
    },

    // 分享链接
    getShareToken: async (pwdId: string, passcode: string) => {
        const { data } = await http.post<QuarkResponse<ShareTokenData>>('/share/token', { pwd_id: pwdId, passcode });
        return data;
    },

    listAllShareFiles: async (pwdId: string, stoken: string, pdirFid: string = '0') => {
        const result: RawFileItem[] = [];
        const stack: string[] = [pdirFid || '0'];
        const visited = new Set<string>();
        const queued = new Set<string>(stack);
        while (stack.length > 0) {
            const dirFid = stack.pop()!;
            queued.delete(dirFid);
            if (visited.has(dirFid)) continue;
            visited.add(dirFid);
            let page = 1;
            let total = Infinity;
            let fetched = 0;
            const dirs: RawFileItem[] = [];
            while (fetched < total) {
                const detail = await quarkApi.getShareDetail(pwdId, stoken, dirFid, page);
                if (detail.status !== 200 || !detail.data) {
                    throw new Error(detail.message || '刷新分享文件列表失败');
                }
                const list = detail.data.list || [];
                result.push(...list);
                fetched += list.length;
                dirs.push(...list.filter((item) => item.dir || item.file_type === 0 || item.obj_category === 'dir'));
                if (detail.metadata?._total !== undefined) total = detail.metadata._total;
                if (list.length === 0 || list.length < 50) break;
                page += 1;
            }
            for (const item of dirs) {
                if (!visited.has(item.fid) && !queued.has(item.fid)) {
                    stack.push(item.fid);
                    queued.add(item.fid);
                }
            }
        }
        return result;
    },

    getShareDetail: async (pid: string, st: string, fid: string = '0', page: number = 1) => {
        const { data } = await http.get<QuarkResponse<ShareDetailData>>('/share/detail', {
            params: {
                pwd_id: pid,
                stoken: st,
                pdir_fid: fid,
                force: 0,
                _page: page,
                _size: 50,
                _fetch_total: 1,
                _fetch_sub_dirs: 0,
                _sort: 'file_type:asc,file_name:asc',
            },
        });
        return data;
    },

    // 文件操作
    saveFiles: async (pid: string, st: string, fids: string[], tokens: string[]) => {
        const { data } = await http.post<QuarkResponse<SaveFilesData>>('/share/save', {
            fid_list: fids,
            fid_token_list: tokens,
            to_pdir_fid: '0',
            pwd_id: pid,
            stoken: st,
            pdir_fid: '0',
            scene: 'link',
        });
        return data;
    },

    queryTask: async (taskId: string, retryIndex: number) => {
        const { data } = await http.get<QuarkResponse<TaskResponse>>('/task', {
            params: { task_id: taskId, retry_index: retryIndex },
        });
        return data;
    },

    getDownloadUrl: async (fids: string[]) => {
        const { data } = await http.post<QuarkResponse<DownloadUrlData[]>>('/file/download', { fids });
        return data;
    },

    deleteFiles: async (fids: string[]) => {
        const { data } = await http.post<QuarkResponse>('/file/delete', {
            action_type: 2,
            filelist: fids,
            exclude_fids: [],
        });
        return data;
    },

    // cookie 可选：登录时用"待验证的 Cookie"发起校验，验证通过前不写入本地存储
    getMemberInfo: async (cookie?: string) => {
        const { data } = await http.get<QuarkResponse<CapacityData>>('/member', {
            params: { fetch_subscribe: true, _ch: 'home', fetch_identity: true },
            headers: cookie ? { 'x-cookie': cookie } : undefined,
        });
        return data;
    },

    logout: async () => {
        const { data } = await http.post<LogoutData>('/logout');
        return data;
    },
};

// 辅助函数
export const collectFiles = (nodes: ShareFileNode[], allFiles: ShareFileNode[] = []) => {
    for (const node of nodes) {
        if (!node.isDir) {
            allFiles.push(node);
        }
        if (node.children.length > 0) {
            collectFiles(node.children, allFiles);
        }
    }
    return allFiles;
};

export const countDirs = (nodes: ShareFileNode[]): number => {
    let total = 0;
    for (const node of nodes) {
        if (node.isDir) total += 1;
        if (node.children.length > 0) total += countDirs(node.children);
    }
    return total;
};

export const parseShareUrl = (url: string) => {
    const cleanUrl = url.replace(/\[.*?\]/g, '').trim();
    let pwdId = '';
    let pdirFid = '0';

    const m1 = cleanUrl.match(/\/s\/([a-zA-Z0-9]+)/);
    if (m1) pwdId = m1[1];

    const passcode = extractSharePasscode(cleanUrl);

    const m3 = cleanUrl.match(/#\/list\/share\/([a-zA-Z0-9]+)/);
    if (m3) pdirFid = m3[1];

    return { pwdId, passcode, pdirFid };
};
