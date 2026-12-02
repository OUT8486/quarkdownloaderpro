import React, { useEffect, useState } from 'react';
import {
    Check,
    CheckSquare,
    ChevronRight,
    Minus,
    Folder,
    FileText,
    Video,
    Music,
    Image as ImageIcon,
    Archive,
    Smartphone,
    FileCode,
    File as FileIcon,
    Square,
} from 'lucide-react';
import { useQuarkStore, fileKey, selectActiveShare } from '../../store/useQuarkStore';
import type { ShareFileNode } from '../../types/quark';
import { cn, formatSize, formatTime } from '../../utils';
import { motion, AnimatePresence } from 'framer-motion';
import { Checkbox } from '../../components/ui/checkbox';
import { ScrollArea } from '../../components/ui/scroll-area';
import { Badge } from '../../components/ui/badge';

const getFileIcon = (name: string, isDir: boolean) => {
    if (isDir) return <Folder className="text-amber-400 fill-amber-400" size={18} />;
    const ext = name.split('.').pop()?.toLowerCase() || '';
    switch (ext) {
        case 'mp4': case 'mkv': case 'avi': case 'mov': case 'wmv': return <Video className="text-indigo-500" size={18} />;
        case 'mp3': case 'flac': case 'wav': return <Music className="text-purple-500" size={18} />;
        case 'jpg': case 'jpeg': case 'png': case 'gif': case 'webp': return <ImageIcon className="text-emerald-500" size={18} />;
        case 'zip': case 'rar': case '7z': case 'tar': return <Archive className="text-orange-500" size={18} />;
        case 'exe': case 'apk': return <Smartphone className="text-slate-600" size={18} />;
        case 'pdf': case 'doc': case 'docx': case 'txt': return <FileText className="text-slate-500" size={18} />;
        case 'ts': case 'js': case 'py': case 'html': return <FileCode className="text-yellow-600" size={18} />;
        default: return <FileIcon className="text-slate-400" size={18} />;
    }
};

const collectDescendantFileIds = (node: ShareFileNode): string[] => {
    if (!node.isDir) return [node.fid];
    return node.children.flatMap(collectDescendantFileIds);
};

const SIZE_COL_CLASS = 'file-tree-size-col items-center justify-end overflow-hidden text-right whitespace-nowrap';
const DATE_COL_CLASS = 'file-tree-date-col items-center justify-end overflow-hidden text-right whitespace-nowrap';

interface FileRowProps {
    node: ShareFileNode;
    /** 所属链接 id：选中键由 (shareId, fid) 组成，不同链接里的同名 fid 不会串选 */
    shareId: string;
    expanded: boolean;
    onToggleExpand: (node: ShareFileNode) => void;
}

const FileRow: React.FC<FileRowProps> = ({ node, shareId, expanded, onToggleExpand }) => {
    const selectedKeys = useQuarkStore((state) => state.selectedKeys);
    const isSelected = selectedKeys.has(fileKey(shareId, node.fid));
    const toggleFileSelection = useQuarkStore((state) => state.toggleFileSelection);
    const setFilesSelection = useQuarkStore((state) => state.setFilesSelection);
    const sizeText = formatSize(node.size);
    const updatedText = node.updated_at ? formatTime(node.updated_at) : '';
    const updatedDateText = updatedText.split(' ')[0] || '';
    const indentWidth = Math.min(node.depth * 14, 84);

    return (
        <motion.div
            layout
            initial={{ opacity: 0, y: 5 }}
            animate={{ opacity: 1, y: 0 }}
            className={cn(
                'group flex w-full min-w-0 items-center gap-2 border-b border-slate-100/30 px-3 py-2.5 transition-all duration-200 sm:gap-3 sm:px-4 sm:py-3 lg:px-6',
                node.isDir ? "cursor-pointer hover:bg-emerald-500/10" : "hover:bg-emerald-500/5",
                isSelected && !node.isDir && 'bg-emerald-500/10 border-l-4 border-l-emerald-500 pl-2 sm:pl-3 lg:pl-5 shadow-sm'
            )}
            onClick={() => node.isDir && onToggleExpand(node)}
        >
            <div className="flex w-4 shrink-0 items-center justify-center sm:w-5">
                {node.isDir && (
                    <motion.div
                        animate={{ rotate: expanded ? 90 : 0 }}
                        className="text-slate-400"
                    >
                        <ChevronRight size={14} strokeWidth={3} className="sm:w-4 sm:h-4" />
                    </motion.div>
                )}
            </div>

            {!node.isDir && (
                <div className="w-4 shrink-0 sm:w-5">
                    <Checkbox
                        checked={isSelected}
                        onCheckedChange={() => toggleFileSelection(shareId, node.fid)}
                        onClick={(e) => e.stopPropagation()}
                    />
                </div>
            )}
            {node.isDir && (() => {
                const descendantFids = collectDescendantFileIds(node);
                const selectedCount = descendantFids.reduce(
                    (count, fid) => count + (selectedKeys.has(fileKey(shareId, fid)) ? 1 : 0),
                    0
                );
                const allSelected = descendantFids.length > 0 && selectedCount === descendantFids.length;
                const partiallySelected = selectedCount > 0 && !allSelected;

                return (
                    <div className="flex w-4 shrink-0 items-center justify-center sm:w-5">
                        <button
                            type="button"
                            disabled={descendantFids.length === 0}
                            onClick={(event) => {
                                event.stopPropagation();
                                setFilesSelection(shareId, descendantFids, !allSelected);
                            }}
                            title={
                                descendantFids.length === 0
                                    ? '文件夹内没有可下载文件'
                                    : allSelected
                                        ? `取消选择此文件夹中的 ${descendantFids.length} 个文件`
                                        : `选择此文件夹中的 ${descendantFids.length} 个文件`
                            }
                            aria-label={allSelected ? '取消全选此文件夹' : '全选此文件夹'}
                            className={cn(
                                'flex h-5 w-5 items-center justify-center rounded-full border transition-all disabled:cursor-not-allowed disabled:opacity-35',
                                allSelected
                                    ? 'border-indigo-500 bg-indigo-500 text-white shadow-sm shadow-indigo-200'
                                    : partiallySelected
                                        ? 'border-indigo-300 bg-indigo-50 text-indigo-500'
                                        : 'border-slate-300 bg-white text-transparent hover:border-indigo-400 hover:bg-indigo-50'
                            )}
                        >
                            {allSelected ? (
                                <Check size={12} strokeWidth={3} />
                            ) : partiallySelected ? (
                                <Minus size={11} strokeWidth={3} />
                            ) : (
                                <span className="h-1.5 w-1.5 rounded-full bg-transparent" />
                            )}
                        </button>
                    </div>
                );
            })()}

            <div className="shrink-0 transition-transform duration-200 group-hover:scale-110">
                {getFileIcon(node.file_name, node.isDir)}
            </div>

            <div className="min-w-0 flex-1">
                <div className="min-w-0" style={{ paddingLeft: indentWidth }}>
                    <p className={cn('truncate font-normal text-[clamp(11px,0.9vw,14px)]', node.isDir ? 'text-slate-900' : 'text-slate-700')}>
                        {node.file_name}
                    </p>
                </div>
            </div>

            <div className={SIZE_COL_CLASS}>
                {!node.isDir && (
                    <span title={sizeText} className="block w-full overflow-hidden text-ellipsis whitespace-nowrap text-[clamp(10px,0.8vw,12px)] font-normal text-slate-700 tabular-nums">
                        {sizeText}
                    </span>
                )}
            </div>

            <div className={DATE_COL_CLASS}>
                {updatedDateText ? (
                    <span title={updatedText} className="block w-full overflow-hidden text-ellipsis whitespace-nowrap text-[clamp(10px,0.8vw,12px)] font-normal text-slate-500 tabular-nums">
                        {updatedDateText}
                    </span>
                ) : null}
            </div>
        </motion.div>
    );
};

export const FileTree: React.FC = () => {
    // 多链接：这里只渲染「当前激活链接」的那棵树，切换链接即切换目录树
    const activeShare = useQuarkStore((state) => selectActiveShare(state));
    const selectedKeys = useQuarkStore((state) => state.selectedKeys);
    const selectAllFiles = useQuarkStore((state) => state.selectAllFiles);
    const clearShareSelection = useQuarkStore((state) => state.clearShareSelection);
    // 展开状态保存在组件本地，避免直接修改 store 里的树对象（那样不会触发 zustand 更新）
    const [expandedMap, setExpandedMap] = useState<Record<string, boolean>>({});

    const activeShareId = activeShare?.id ?? null;
    const files = activeShare?.files ?? null;

    // 切换链接 / 重新解析后都是（另一）棵树，清空本地展开记录，回到解析阶段给出的默认展开状态
    useEffect(() => {
        setExpandedMap({});
    }, [activeShareId, files]);

    const toggleExpand = (node: ShareFileNode): void => {
        setExpandedMap((prev) => ({ ...prev, [node.fid]: !(prev[node.fid] ?? node.expanded) }));
    };

    const allFiles = activeShare?.allFiles ?? [];
    const isAllSelected = !!activeShare && allFiles.length > 0
        && allFiles.every((file) => selectedKeys.has(fileKey(activeShare.id, file.fid)));

    const handleToggleSelectAll = () => {
        if (!activeShare || allFiles.length === 0) return;
        if (isAllSelected) clearShareSelection(activeShare.id);
        else selectAllFiles(activeShare.id);
    };

    const renderNodes = (nodes: ShareFileNode[], shareId: string) => {
        return nodes.map(node => {
            // 未手动切换过时沿用解析阶段给出的初始值（根节点默认展开）
            const expanded = expandedMap[node.fid] ?? node.expanded;
            return (
                <React.Fragment key={node.fid}>
                    <FileRow node={node} shareId={shareId} expanded={expanded} onToggleExpand={toggleExpand} />
                    <AnimatePresence>
                        {node.isDir && expanded && node.children.length > 0 && (
                            <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: 'auto', opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                className="overflow-hidden"
                            >
                                {renderNodes(node.children, shareId)}
                            </motion.div>
                        )}
                    </AnimatePresence>
                </React.Fragment>
            );
        });
    };

    if (!activeShare || !files || files.length === 0) return null;

    return (
        <div className="file-tree-panel glass-effect flex h-full min-h-0 flex-1 flex-col overflow-hidden rounded-[1.5rem] border-white/40">
            <ScrollArea className="min-h-0 flex-1" type="auto">
                <div className="sticky top-0 z-10 flex w-full min-w-0 items-center gap-2 border-b border-white/20 bg-white/70 px-3 py-3 text-[11px] font-semibold tracking-[0.08em] text-slate-500 backdrop-blur-xl sm:gap-3 sm:px-4 sm:py-4 lg:px-6">
                    <div className="w-4 shrink-0 sm:w-5" />
                    <div className="w-4 shrink-0 sm:w-5" />
                    <div className="w-[18px] shrink-0" />
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                        <div className="min-w-0 truncate">
                            文件列表
                            <span className="ml-2 text-[10px] font-bold normal-case tracking-normal text-indigo-500/80 tabular-nums">
                                {activeShare.allFiles.length} 个文件
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={handleToggleSelectAll}
                            disabled={allFiles.length === 0}
                            title={isAllSelected ? '取消选中当前分享根目录及所有子文件夹中的文件' : '全选当前分享根目录及所有子文件夹中的文件'}
                            className={cn(
                                'ml-auto flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[10px] font-bold transition-colors disabled:opacity-40',
                                isAllSelected
                                    ? 'bg-indigo-50 text-indigo-600 hover:bg-indigo-100'
                                    : 'text-slate-500 hover:bg-white hover:text-indigo-600'
                            )}
                        >
                            {isAllSelected ? <CheckSquare size={13} /> : <Square size={13} />}
                            {isAllSelected ? '取消全选' : '全选文件'}
                        </button>
                    </div>
                    <div className={SIZE_COL_CLASS}>大小</div>
                    <div className={DATE_COL_CLASS}>日期</div>
                </div>
                <div className="flex flex-col">
                    {renderNodes(files, activeShare.id)}
                </div>
            </ScrollArea>

            <div className="shrink-0 border-t border-white/20 bg-white/40 p-3 text-center">
                <Badge variant="secondary" className="bg-transparent border-0 text-slate-400 font-bold">
                    显示范围：当前链接根目录及所有子目录
                </Badge>
            </div>
        </div>
    );
};
