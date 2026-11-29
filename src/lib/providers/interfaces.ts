export interface IpIntelResult {
  country: string;
  asn: string;
  isDatacenter: boolean;
  isTor: boolean;
}

export interface IpIntelProvider {
  lookup(ip: string): Promise<IpIntelResult>;
}

export interface EmailIntelResult {
  isDisposable: boolean;
  hasMx: boolean | null; // null = lookup failed/timed out (fail-open)
}

export interface EmailIntelProvider {
  checkDomain(domain: string): Promise<EmailIntelResult>;
}

export interface PasswordCheckProvider {
  isCommonPassword(password: string): boolean;
}
