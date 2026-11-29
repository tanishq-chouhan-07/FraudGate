import type { PasswordCheckProvider } from "./interfaces";
import { getOfflineData } from "./offline-data";

export class OfflinePasswordCheckProvider implements PasswordCheckProvider {
  isCommonPassword(password: string): boolean {
    const data = getOfflineData();
    return data.commonPasswords.has(password.trim().toLowerCase());
  }
}
