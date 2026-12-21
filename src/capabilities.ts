import type { JupyterFrontEnd } from '@jupyterlab/application';

/**
 * The command of jupyterlab-frontend-capabilities through which an extension
 * tells kernels what the frontend supports, without depending on its package.
 */
export const REGISTER_CAPABILITY = 'frontend-capabilities:register';

/**
 * Tells kernels that this frontend speaks a protocol, once all plugins are
 * activated, if jupyterlab-frontend-capabilities is installed. Code in the
 * kernel can then tell whether a frontend shows what it sends.
 */
export function announceCapability(
  app: JupyterFrontEnd,
  name: string,
  protocols: number[]
): void {
  void app.restored.then(async () => {
    if (!app.commands.hasCommand(REGISTER_CAPABILITY)) {
      return;
    }
    try {
      await app.commands.execute(REGISTER_CAPABILITY, { name, protocols });
    } catch (reason) {
      console.warn(`${name}: could not announce it to kernels`, reason);
    }
  });
}
