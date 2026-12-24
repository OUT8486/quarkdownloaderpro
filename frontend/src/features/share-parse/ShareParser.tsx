import React, { useState, useEffect, useRef } from 'react';
import { Download, Loader2, Link2, Zap } from 'lucide-react';
import { useQuarkStore } from '../../store/useQuarkStore';
import { quarkApi, parseShareUrl, collectFiles, countDirs } from '../../services/quarkApi';
import type { RawFileItem, ShareFileNode } from '../../types/quark';
import { getErrorMessage, cn } from '../../utils';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { SearchContainer, GradientGlow } from '../../components/ui/card';
import { downloadSelectedFiles } from '../download/downloadBatch';
import { motion, AnimatePresence } from 'framer-motion';

type ParseProgressReporter = (list: RawFileItem[], depth: number, page: number) => void;

// 本次输入的解析进度：多条链接可以同时保留在列表里，
// 进度文案只属于「当前这一次解析」，因此放组件本地 state，不写进任何一条链接的状态里
interface ParseStatus {
    text: string;
    type: 'info' | 'success' | 'error' | 'warn';
}

const isDirectory = (item: RawFileItem) => item.dir || item.file_type === 0 || item.obj_category === 'dir';

// 解析状态文案配色，按 statusType 选择
const STATUS_TEXT_CLASS: Record<ParseStatus['type'], string> = {
    info: 'text-slate-500',
    success: 'text-emerald-600',
    error: 'text-rose-500',
    warn: 'text-amber-600',
};

export const ShareParser: React.FC = () => {
    const [url, setUrl] = useState('');
    const {
        cookie,
        shares,
        selectedKeys,
        downloading,
        upsertShare,
        updateShare,
        addLog,
        notify,
        addHistory,
        pendingParseUrl,
        clearPendingParse
    } = useQuarkStore();
    const [loading, setLoading] = useState(false);
    const [showSuccessPulse, setShowSuccessPulse] = useState(false);
    const [parseStatus, setParseStatus] = useState<ParseStatus | null>(null);

    // 已解析任意一条链接就算「已解析」：多链接是追加式的，不会因为再次输入而清空
    const isParsed = shares.length > 0;

    // 解析重入保护：Enter 键路径会绕过按钮的 disabled
    const parseInFlightRef = useRef(false);

    const getFileListPaged = async (
        pid: string,
        st: string,
        fid: string = '0',
        depth: number = 0,
        onPageLoaded?: ParseProgressReporter,
        onShareMeta?: (isOwner: boolean) => void
    ) => {
        let all: RawFileItem[] = [];
        let page = 1;
        let total = Infinity;

        while (all.length < total) {
            const res = await quarkApi.getShareDetail(pid, st, fid, page);
            if (res.status !== 200 || !res.data) {
                throw new Error(res.message || '获取文件列表失败');
            }

            const list = (res.data.list || []) as RawFileItem[];
            if (res.data.is_owner === 1 || res.data.is_owner === true) {
                onShareMeta?.(true);
            }
            if (res.metadata?._total !== undefined) {
                total = res.metadata._total;
            } else if (list.length === 0) {
                break;
            }

            all = [...all, ...list];
            onPageLoaded?.(list, depth, page);

            if (list.length < 50) break;
            page++;
        }
        return all;
    };

    const getFileTreeRecursive = async (
        pid: string,
        st: string,
        fid: string = '0',
        depth: number = 0,
        parentPath: string = '',
        onPageLoaded?: ParseProgressReporter,
        onShareMeta?: (isOwner: boolean) => void
    ): Promise<ShareFileNode[]> => {
        const list = await getFileListPaged(pid, st, fid, depth, onPageLoaded, onShareMeta);
        const nodes: ShareFileNode[] = [];

        for (const item of list) {
            const isDir = isDirectory(item);
            const path = parentPath ? `${parentPath}/${item.file_name}` : item.file_name;

            const node: ShareFileNode = {
                fid: item.fid,
                file_name: item.file_name,
                size: item.size || 0,
                format_type: item.format_type || '',
                updated_at: item.updated_at || item.l_updated_at || 0,
                share_fid_token: item.share_fid_token || '',
                isDir,
                depth,
                path,
                children: [],
                expanded: depth === 0,
            };

            if (isDir) {
                node.children = await getFileTreeRecursive(pid, st, item.fid, depth + 1, path, onPageLoaded, onShareMeta);
            }
            nodes.push(node);
        }
        return nodes;
    };

    // overrideUrl 用于「重新解析」：effect 里刚 setUrl 的 state 还没生效，必须显式传入目标链接
    const handleParse = async (overrideUrl?: string) => {
        const targetUrl = (overrideUrl ?? url).trim();
        if (loading || parseInFlightRef.current) return; // 已有解析在跑，直接忽略（避免两次解析互相覆盖）
        if (!targetUrl) return;
        if (!cookie) {
            const message = '请先登录账号';
            setParseStatus({ text: message, type: 'warn' });
            notify(message, 'warn');
            return;
        }

        const { pwdId, passcode, pdirFid } = parseShareUrl(targetUrl);
        if (!pwdId) {
            const message = '无法从链接中提取分享 ID';
            setParseStatus({ text: `解析失败: ${message}`, type: 'error' });
            addLog(`解析失败: ${message}`, 'error');
            notify(`解析失败: ${message}`, 'error');
            return;
        }

        // 同一条链接（pwdId 相同）再次解析：先标记为解析中，成功后原地更新，失败也只影响它自己
        const isRefresh = shares.some((share) => share.id === pwdId);
        if (isRefresh) {
            updateShare(pwdId, { parsing: true, status: '正在重新解析...', statusType: 'info' });
        }

        parseInFlightRef.current = true;
        setLoading(true);
        setShowSuccessPulse(false);
        setParseStatus({ text: isRefresh ? '正在重新解析...' : '正在获取访问令牌...', type: 'info' });
        addLog(`开始解析: ${targetUrl.substring(0, 50)}...`);

        let shareIsOwner = false;
        const parseStats = {
            scannedItems: 0,
            scannedFiles: 0,
            scannedDirs: 0,
            lastToastAt: 0,
        };

        const reportParseProgress: ParseProgressReporter = (list, depth, page) => {
            let fileCount = 0;
            let dirCount = 0;

            for (const item of list) {
                if (isDirectory(item)) dirCount += 1;
                else fileCount += 1;
            }

            parseStats.scannedItems += list.length;
            parseStats.scannedFiles += fileCount;
            parseStats.scannedDirs += dirCount;

            const message = `解析中：已扫描 ${parseStats.scannedItems} 项（文件 ${parseStats.scannedFiles}，目录 ${parseStats.scannedDirs}）`;
            setParseStatus({ text: message, type: 'info' });

            const now = Date.now();
            const shouldNotify = now - parseStats.lastToastAt > 1000 || depth === 0 || page === 1;
            if (shouldNotify) {
                notify(message, 'info');
                parseStats.lastToastAt = now;
            }
        };

        try {
            notify('正在获取访问令牌...', 'info');
            const resToken = await quarkApi.getShareToken(pwdId, passcode);
            if (!resToken.data?.stoken) throw new Error(resToken.message || '获取访问令牌失败');

            const stoken = resToken.data.stoken;
            notify('正在解析目录结构...', 'info');
            const files = await getFileTreeRecursive(
                pwdId,
                stoken,
                pdirFid,
                0,
                '',
                reportParseProgress,
                (isOwner) => { shareIsOwner ||= isOwner; }
            );
            const allFiles = collectFiles(files);

            // 追加式写入：id 用 pwdId，同链接原地更新；已解析的其它链接完全不受影响
            upsertShare({
                id: pwdId,
                pwdId,
                stoken,
                shareUrl: targetUrl,
                passcode,
                isOwner: shareIsOwner,
                files,
                status: `解析完成，共 ${allFiles.length} 个文件`,
                statusType: 'success',
                parsing: false,
                parsedAt: Date.now(),
            });
            // 解析成功才写入历史：文件数 / 目录数（递归）/ 总大小，pwdId 相同则覆盖旧记录
            addHistory({
                id: pwdId,
                url: targetUrl,
                pwdId,
                fileCount: allFiles.length,
                dirCount: countDirs(files),
                totalSize: allFiles.reduce((sum: number, file: ShareFileNode) => sum + file.size, 0),
                parsedAt: Date.now(),
            });
            setShowSuccessPulse(true);
            // 清空输入框，方便直接粘贴下一条链接（已解析的链接保留在链接条里）；
            // 解析期间用户若已经粘贴了下一条，就不要把新内容一起抹掉
            setUrl((current) => (current.trim() === targetUrl ? '' : current));
            const linkCount = isRefresh ? shares.length : shares.length + 1;
            setParseStatus({
                text: `解析完成，共 ${allFiles.length} 个文件 · 已保留 ${linkCount} 条链接，可继续粘贴下一条`,
                type: 'success',
            });
            notify(`解析成功，发现 ${allFiles.length} 个文件`, 'success');
            addLog(`解析成功，发现 ${allFiles.length} 个文件`, 'success');
        } catch (err: unknown) {
            const message = getErrorMessage(err);
            // 失败只落在本地状态与（若已存在）该链接自己的状态上，其它链接继续可用
            setParseStatus({ text: `解析失败: ${message}`, type: 'error' });
            if (isRefresh) {
                updateShare(pwdId, {
                    parsing: false,
                    status: `解析失败: ${message}`,
                    statusType: 'error',
                });
            }
            addLog(`解析失败: ${message}`, 'error');
            notify(`解析失败: ${message}`, 'error');
        } finally {
            parseInFlightRef.current = false;
            setLoading(false);
        }
    };

    const handleDownloadSelected = () => {
        if (selectedKeys.size === 0) {
            notify('请先在文件树中勾选要下载的文件', 'warn');
            return;
        }
        void downloadSelectedFiles();
    };

    // handleParse 每次渲染都会重建，用 ref 保存最新引用：一键重新解析的 effect
    // 因此无需把整段解析逻辑塞进依赖数组，也不会读到过期的 loading / cookie
    const handleParseRef = useRef(handleParse);
    useEffect(() => {
        handleParseRef.current = handleParse;
    });

    // 一键重新解析：解析历史点击后写入 pendingParseUrl，切回本页时自动发起解析
    useEffect(() => {
        if (!pendingParseUrl) return;
        // 重入保护：解析进行中就直接忽略，保证同一次请求不会触发第二次解析
        if (loading || parseInFlightRef.current) return;

        setUrl(pendingParseUrl);
        clearPendingParse();
        void handleParseRef.current(pendingParseUrl);
    }, [pendingParseUrl, loading, clearPendingParse]);

    return (
        <div className="relative">
            <div className="relative group">
                <GradientGlow />
                <SearchContainer className="relative pr-2">
                    <div className="flex items-center pl-4 text-slate-400 group-focus-within:text-indigo-500 transition-colors">
                        <Link2 size={20} />
                    </div>
                    <Input
                        value={url}
                        onChange={(e) => setUrl(e.target.value)}
                        placeholder="粘贴夸克网盘分享链接，支持连续添加多条..."
                        className="border-0 bg-transparent shadow-none focus-visible:ring-0 focus-visible:bg-transparent h-14 font-medium"
                        onKeyDown={(e) => e.key === 'Enter' && handleParse()}
                    />

                    <div className="flex items-center gap-2.5">
                        <Button
                            onClick={() => handleParse()}
                            disabled={loading || !url.trim()}
                            variant={isParsed ? "default" : "gradient"}
                            size="xl"
                            className={cn(
                                "relative overflow-hidden rounded-xl px-10 font-bold flex items-center gap-2 transition-all duration-700",
                                isParsed
                                    ? "bg-gradient-to-r from-indigo-500 via-purple-500 to-indigo-600 text-white shadow-[0_0_20px_rgba(99,102,241,0.3)] border-0"
                                    : "hover:scale-[1.02] active:scale-[0.98]"
                            )
                            }
                        >
                            <AnimatePresence mode="wait">
                                {loading ? (
                                    <motion.div key="loading" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                                        <Loader2 size={18} className="animate-spin" />
                                    </motion.div>
                                ) : (
                                    <motion.div
                                        key={isParsed ? "success" : "idle"}
                                        initial={{ y: 5, opacity: 0 }}
                                        animate={{ y: 0, opacity: 1 }}
                                        className="flex items-center gap-2"
                                    >
                                        {isParsed ? <Zap size={18} className="fill-white animate-pulse" /> : <Zap size={18} />}
                                        <span>解析提取</span>
                                    </motion.div>
                                )}
                            </AnimatePresence>
                            {(showSuccessPulse || isParsed) && (
                                <motion.div
                                    className="absolute inset-0 bg-gradient-to-r from-transparent via-white/20 to-transparent -skew-x-12"
                                    animate={{ left: ['-100%', '200%'] }}
                                    transition={{ repeat: Infinity, duration: 2, ease: "linear" }}
                                />
                            )}
                        </Button>

                        <AnimatePresence>
                            {isParsed && (
                                <motion.div
                                    initial={{ opacity: 0, x: -8, scale: 0.92 }}
                                    animate={{ opacity: 1, x: 0, scale: 1 }}
                                    exit={{ opacity: 0, x: -8, scale: 0.92 }}
                                >
                                    <Button
                                        type="button"
                                        onClick={handleDownloadSelected}
                                        disabled={selectedKeys.size === 0 || downloading}
                                        variant="outline"
                                        title={selectedKeys.size === 0 ? '请先在文件树中勾选文件' : '下载当前已选文件'}
                                        className="h-10 rounded-lg border-indigo-100 bg-indigo-50/70 px-3 text-[11px] font-bold text-indigo-600 shadow-sm hover:border-indigo-200 hover:bg-indigo-100 hover:text-indigo-700 disabled:opacity-45"
                                    >
                                        {downloading ? (
                                            <Loader2 size={14} className="animate-spin" />
                                        ) : (
                                            <Download size={14} />
                                        )}
                                        <span>{downloading ? '下载中' : '下载所选文件'}</span>
                                        {selectedKeys.size > 0 && (
                                            <span className="flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-indigo-600 px-1 text-[10px] font-black text-white tabular-nums">
                                                {selectedKeys.size > 99 ? '99+' : selectedKeys.size}
                                            </span>
                                        )}
                                    </Button>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </SearchContainer>

                {/* 本次解析的状态：多链接追加解析时，这里显示的是「这一次」的进度，失败也能看到原因 */}
                {parseStatus && (
                    <div className={cn("mt-2 pl-4 text-xs font-medium", STATUS_TEXT_CLASS[parseStatus.type])} title={parseStatus.text}>
                        {parseStatus.text}
                    </div>
                )}

            </div>
        </div>
    );
};
