import { reactive } from 'vue'

interface ConfirmState {
  open: boolean
  title: string
  content: string
  danger: boolean
  resolve: ((value: boolean) => void) | null
}

export const confirmState = reactive<ConfirmState>({
  open: false,
  title: '',
  content: '',
  danger: false,
  resolve: null,
})

export function confirmDialog(options: { title?: string; content: string; danger?: boolean }): Promise<boolean> {
  return new Promise((resolve) => {
    confirmState.title = options.title ?? '确认操作'
    confirmState.content = options.content
    confirmState.danger = options.danger ?? false
    confirmState.resolve = resolve
    confirmState.open = true
  })
}

export function settleConfirm(value: boolean) {
  confirmState.open = false
  const resolve = confirmState.resolve
  confirmState.resolve = null
  resolve?.(value)
}
