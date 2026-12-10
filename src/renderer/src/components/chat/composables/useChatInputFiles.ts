import { ref, type Ref } from 'vue'
import type { MessageFile } from '@shared/types/agent-interface'
import { createFileClient } from '@api/FileClient'
import { notifyRenderer } from '@renderer-notifications/rendererNotificationPort'
import { calculateImageTokens, getClipboardImageInfo, imageFileToBase64 } from '@/lib/image'
import { approximateTokenSize } from 'tokenx'

export interface PromptFileItem {
  id: string
  name: string
  type: string
  size: number
  path: string
  description?: string
  content?: string
  createdAt: number
}

const MAX_CHAT_ATTACHMENT_BYTES = 30 * 1024 * 1024

type AttachmentErrorReasonCode =
  | 'FILE_EMPTY'
  | 'FILE_TOO_LARGE'
  | 'FILE_UNSUPPORTED'
  | 'FILE_CORRUPTED'
  | 'FILE_UNREADABLE'

const ATTACHMENT_ERROR_REASON_KEYS: Record<AttachmentErrorReasonCode, string> = {
  FILE_EMPTY: 'chat.input.fileUploadReason.empty',
  FILE_TOO_LARGE: 'chat.input.fileUploadReason.tooLarge',
  FILE_UNSUPPORTED: 'chat.input.fileUploadReason.unsupported',
  FILE_CORRUPTED: 'chat.input.fileUploadReason.corrupted',
  FILE_UNREADABLE: 'chat.input.fileUploadReason.unreadable'
}

function extractAttachmentErrorCode(error: unknown): AttachmentErrorReasonCode | null {
  const message = error instanceof Error ? error.message : String(error ?? '')
  const match = message.match(
    /\[(FILE_EMPTY|FILE_TOO_LARGE|FILE_UNSUPPORTED|FILE_CORRUPTED|FILE_UNREADABLE)\]/
  )
  return (match?.[1] as AttachmentErrorReasonCode | undefined) ?? null
}

export function useChatInputFiles(
  fileInput: Ref<HTMLInputElement | undefined>,
  emit: (event: 'file-upload', files: MessageFile[]) => void,
  t: (key: string, params?: any) => string
) {
  const fileClient = createFileClient()
  const selectedFiles = ref<MessageFile[]>([])

  const getDisplayFileName = (file: File): string => {
    return file.name?.trim() || t('chat.input.unnamedFile')
  }

  const formatFailedFileNames = (fileNames: string[]): string => {
    const visibleNames = fileNames.slice(0, 3).join(', ')
    const remainingCount = fileNames.length - 3
    if (remainingCount <= 0) {
      return visibleNames
    }

    return `${visibleNames}${t('chat.input.fileUploadFailedMore', { count: remainingCount })}`
  }

  const showFileProcessingError = (
    fileNames: string[],
    reasonCodes: AttachmentErrorReasonCode[] = []
  ) => {
    if (fileNames.length === 0) {
      return
    }

    const baseDescription = t('chat.input.fileUploadFailedDesc', {
      count: fileNames.length,
      names: formatFailedFileNames(fileNames)
    })
    const uniqueReasons = Array.from(new Set(reasonCodes)).map((code) =>
      t(ATTACHMENT_ERROR_REASON_KEYS[code])
    )
    const description =
      uniqueReasons.length > 0
        ? `${baseDescription} (${uniqueReasons.join('; ')})`
        : baseDescription

    notifyRenderer({
      kind: 'error',
      code: 'chat.attachment.processingFailed',
      title: t('chat.input.fileUploadFailed'),
      description
    })
  }

  const processFile = async (
    file: File,
    isImage: boolean = false,
    onError?: (error: unknown) => void
  ): Promise<MessageFile | null> => {
    try {
      if (isImage || file.type.startsWith('image/')) {
        if (file.size === 0) {
          throw new Error(`[FILE_EMPTY] Image file is empty: ${getDisplayFileName(file)}`)
        }
        if (file.size > MAX_CHAT_ATTACHMENT_BYTES) {
          throw new Error(`[FILE_TOO_LARGE] Image file exceeds limit: ${getDisplayFileName(file)}`)
        }
        const base64 = (await imageFileToBase64(file)) as string
        const imageInfo = await getClipboardImageInfo(file)

        const tempFilePath = await fileClient.writeImageBase64({
          name: file.name ?? 'image',
          content: base64
        })

        return {
          name: file.name ?? 'image',
          content: base64,
          mimeType: file.type,
          metadata: {
            fileName: file.name ?? 'image',
            fileSize: file.size,
            fileDescription: file.type,
            fileCreated: new Date().toISOString(),
            fileModified: new Date().toISOString()
          },
          token: calculateImageTokens(imageInfo.width, imageInfo.height),
          path: tempFilePath,
          thumbnail: imageInfo.compressedBase64
        }
      }

      const path = fileClient.getPathForFile(file)
      if (!path) {
        throw new Error(`Cannot resolve file path for ${getDisplayFileName(file)}`)
      }
      const mimeType = await fileClient.getMimeType(path)
      return await fileClient.prepareFile(path, mimeType)
    } catch (error) {
      onError?.(error)
      console.error('File processing failed:', error)
      return null
    }
  }

  const processDroppedFile = async (
    file: File,
    onError?: (error: unknown) => void
  ): Promise<MessageFile | null> => {
    try {
      const path = fileClient.getPathForFile(file)
      if (!path) {
        throw new Error(`Cannot resolve file path for ${getDisplayFileName(file)}`)
      }

      if (file.type === '') {
        const isDirectory = await fileClient.isDirectory(path)
        if (isDirectory) {
          return await fileClient.prepareDirectory(path)
        }
      }

      const mimeType = await fileClient.getMimeType(path)
      return await fileClient.prepareFile(path, mimeType)
    } catch (error) {
      onError?.(error)
      console.error('Dropped file processing failed:', error)
      return null
    }
  }

  const emitFiles = () => emit('file-upload', selectedFiles.value)

  const processIncomingFiles = async (
    files: FileList,
    processor: (file: File, onError: (error: unknown) => void) => Promise<MessageFile | null>
  ) => {
    let addedCount = 0
    const failedFileNames: string[] = []
    const reasonCodes: AttachmentErrorReasonCode[] = []

    for (const file of Array.from(files)) {
      let lastError: unknown = null
      const fileInfo = await processor(file, (error) => {
        lastError = error
      })
      if (fileInfo) {
        selectedFiles.value.push(fileInfo)
        addedCount += 1
      } else {
        failedFileNames.push(getDisplayFileName(file))
        const reasonCode = extractAttachmentErrorCode(lastError)
        if (reasonCode) {
          reasonCodes.push(reasonCode)
        }
      }
    }

    if (addedCount > 0) {
      emitFiles()
    }

    showFileProcessingError(failedFileNames, reasonCodes)
  }

  const handleFileSelect = async (e: Event) => {
    const files = (e.target as HTMLInputElement).files

    if (files && files.length > 0) {
      await processIncomingFiles(files, (file, onError) => processFile(file, false, onError))
    }

    if (e.target) {
      ;(e.target as HTMLInputElement).value = ''
    }
  }

  const handlePaste = async (e: ClipboardEvent, fromCapture = false) => {
    if (!fromCapture && (e as any)?._deepchatHandled) return
    ;(e as any)._deepchatHandled = true

    const files = e.clipboardData?.files
    if (files && files.length > 0) {
      await processIncomingFiles(files, (file, onError) =>
        processFile(file, file.type.startsWith('image/'), onError)
      )
    }
  }

  const handleDrop = async (files: FileList) => {
    await processIncomingFiles(files, processDroppedFile)
  }

  const deleteFile = (idx: number) => {
    selectedFiles.value.splice(idx, 1)
    emitFiles()
    if (fileInput.value) {
      fileInput.value.value = ''
    }
  }

  const updateFile = (idx: number, update: Partial<MessageFile>) => {
    const current = selectedFiles.value[idx]
    if (!current) {
      return
    }

    selectedFiles.value.splice(idx, 1, { ...current, ...update })
    emitFiles()
  }

  const clearFiles = () => {
    selectedFiles.value = []
    emitFiles()
    if (fileInput.value) {
      fileInput.value.value = ''
    }
  }

  const handlePromptFiles = async (files: PromptFileItem[]) => {
    if (!files || files.length === 0) return

    let addedCount = 0
    let errorCount = 0

    for (const fileItem of files) {
      try {
        const exists = selectedFiles.value.some((f) => f.name === fileItem.name)
        if (exists) {
          continue
        }

        const messageFile: MessageFile = {
          name: fileItem.name,
          content: fileItem.content || '',
          mimeType: fileItem.type || 'application/octet-stream',
          metadata: {
            fileName: fileItem.name,
            fileSize: fileItem.size || 0,
            fileDescription: fileItem.description || '',
            fileCreated: new Date(fileItem.createdAt || Date.now()).toISOString(),
            fileModified: new Date(fileItem.createdAt || Date.now()).toISOString()
          },
          token: approximateTokenSize(fileItem.content || ''),
          path: fileItem.path || fileItem.name
        }

        if (!messageFile.content && fileItem.path) {
          try {
            const fileContent = await fileClient.readFile(fileItem.path)
            messageFile.content = fileContent
            messageFile.token = approximateTokenSize(fileContent)
          } catch (error) {
            console.warn(`Failed to read file content: ${fileItem.path}`, error)
          }
        }

        selectedFiles.value.push(messageFile)
        addedCount++
      } catch (error) {
        console.error('Failed to process prompt file:', fileItem, error)
        errorCount++
      }
    }

    if (addedCount > 0) {
      emitFiles()
    }

    if (errorCount > 0) {
      notifyRenderer({
        kind: 'error',
        code: 'chat.promptAttachment.addFailed',
        title: t('chat.input.promptFilesError'),
        description: t('chat.input.promptFilesErrorDesc', { count: errorCount })
      })
    }
  }

  const openFilePicker = () => {
    fileInput.value?.click()
  }

  return {
    selectedFiles,
    handleFileSelect,
    handlePaste,
    handleDrop,
    deleteFile,
    updateFile,
    clearFiles,
    handlePromptFiles,
    openFilePicker
  }
}
