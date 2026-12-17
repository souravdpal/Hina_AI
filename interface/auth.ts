export interface AuthUser {
  id: number;
  email: string;
  name: string;
}

export interface JwtPayload {
  sub: number;
  email: string;
  name: string;
  iat: number;
  exp: number;
}

export interface AuthResponse {
  ok: boolean;
  user?: AuthUser;
  error?: string;
}
