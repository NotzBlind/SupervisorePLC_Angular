import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';
import { getStoredAuthToken } from './auth-token';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const token = getStoredAuthToken();
  const request = token ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } }) : req;

  return next(request).pipe(
    catchError((error: unknown) => {
      const httpError = error as HttpErrorResponse;
      const detail = String(httpError?.error?.detail || '').trim().toLowerCase();
      if (httpError?.status === 401 && token && detail.includes('sessione terminata da un altro login')) {
        auth.handleSessionInvalidated();
      }
      return throwError(() => error);
    }),
  );
};
