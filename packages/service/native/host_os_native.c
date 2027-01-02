/**
 * Minimal ABI-stable N-API addon for domain-host OS primitives (#1015):
 * - setNonDumpable(): prctl(PR_SET_DUMPABLE, 0) on Linux
 * - tryLockExclusive(fd): flock(LOCK_EX | LOCK_NB) on Unix / LockFileEx on Windows
 * - unlockFile(fd): flock(LOCK_UN) on Unix / UnlockFileEx on Windows
 * - isPipeClientSameUser(fd): verify Windows Named Pipe client SID matches current user
 *
 * Uses stable N-API v8 ABI directly with zero node-gyp or external header deps.
 */

#include <stddef.h>
#include <stdint.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <io.h>
#include <windows.h>
#define NAPI_EXPORT __declspec(dllexport)
#else
#include <errno.h>
#include <sys/file.h>
#include <unistd.h>
#ifdef __linux__
#include <sys/prctl.h>
#endif
#define NAPI_EXPORT __attribute__((visibility("default")))
#endif

typedef struct napi_env__* napi_env;
typedef struct napi_value__* napi_value;
typedef struct napi_callback_info__* napi_callback_info;

typedef enum {
  napi_ok = 0,
} napi_status;

typedef napi_value (*napi_callback)(napi_env env, napi_callback_info info);

typedef enum {
  napi_default = 0,
  napi_enumerable = 1 << 2,
} napi_property_attributes;

typedef struct {
  const char* utf8name;
  napi_value name;
  napi_callback method;
  napi_callback getter;
  napi_callback setter;
  napi_value value;
  napi_property_attributes attributes;
  void* data;
} napi_property_descriptor;

typedef napi_value (*napi_addon_register_func)(napi_env env, napi_value exports);

typedef struct {
  int nm_version;
  unsigned int nm_flags;
  const char* nm_filename;
  napi_addon_register_func nm_register_func;
  const char* nm_modname;
  void* nm_priv;
  void* reserved[4];
} napi_module;

#ifdef _WIN32
typedef napi_status (*fn_napi_define_properties)(
    napi_env env, napi_value object, size_t property_count, const napi_property_descriptor* properties);
typedef napi_status (*fn_napi_get_cb_info)(
    napi_env env, napi_callback_info cbinfo, size_t* argc, napi_value* argv, napi_value* this_arg, void** data);
typedef napi_status (*fn_napi_get_value_int32)(napi_env env, napi_value value, int32_t* result);
typedef napi_status (*fn_napi_get_boolean)(napi_env env, int value, napi_value* result);
typedef napi_status (*fn_napi_get_undefined)(napi_env env, napi_value* result);
typedef napi_status (*fn_napi_throw_error)(napi_env env, const char* code, const char* msg);

typedef BOOL(WINAPI* fn_ImpersonateNamedPipeClient)(HANDLE);
typedef BOOL(WINAPI* fn_RevertToSelf)(void);
typedef BOOL(WINAPI* fn_OpenThreadToken)(HANDLE, DWORD, BOOL, PHANDLE);
typedef BOOL(WINAPI* fn_OpenProcessToken)(HANDLE, DWORD, PHANDLE);
typedef BOOL(WINAPI* fn_GetTokenInformation)(HANDLE, TOKEN_INFORMATION_CLASS, LPVOID, DWORD, PDWORD);
typedef BOOL(WINAPI* fn_EqualSid)(PSID, PSID);
typedef intptr_t(__cdecl* fn_get_osfhandle)(int);

static fn_napi_define_properties p_napi_define_properties = NULL;
static fn_napi_get_cb_info p_napi_get_cb_info = NULL;
static fn_napi_get_value_int32 p_napi_get_value_int32 = NULL;
static fn_napi_get_boolean p_napi_get_boolean = NULL;
static fn_napi_get_undefined p_napi_get_undefined = NULL;
static fn_napi_throw_error p_napi_throw_error = NULL;

static fn_ImpersonateNamedPipeClient p_ImpersonateNamedPipeClient = NULL;
static fn_RevertToSelf p_RevertToSelf = NULL;
static fn_OpenThreadToken p_OpenThreadToken = NULL;
static fn_OpenProcessToken p_OpenProcessToken = NULL;
static fn_GetTokenInformation p_GetTokenInformation = NULL;
static fn_EqualSid p_EqualSid = NULL;
static fn_get_osfhandle p_ucrt_get_osfhandle = NULL;

static int resolve_napi_symbols(void) {
  if (p_napi_define_properties != NULL) {
    return 1;
  }
  HMODULE mod = GetModuleHandleW(NULL);
  if (!mod) {
    return 0;
  }
  p_napi_define_properties = (fn_napi_define_properties)GetProcAddress(mod, "napi_define_properties");
  p_napi_get_cb_info = (fn_napi_get_cb_info)GetProcAddress(mod, "napi_get_cb_info");
  p_napi_get_value_int32 = (fn_napi_get_value_int32)GetProcAddress(mod, "napi_get_value_int32");
  p_napi_get_boolean = (fn_napi_get_boolean)GetProcAddress(mod, "napi_get_boolean");
  p_napi_get_undefined = (fn_napi_get_undefined)GetProcAddress(mod, "napi_get_undefined");
  p_napi_throw_error = (fn_napi_throw_error)GetProcAddress(mod, "napi_throw_error");

  HMODULE advapi = LoadLibraryW(L"advapi32.dll");
  if (advapi) {
    p_ImpersonateNamedPipeClient = (fn_ImpersonateNamedPipeClient)GetProcAddress(advapi, "ImpersonateNamedPipeClient");
    p_RevertToSelf = (fn_RevertToSelf)GetProcAddress(advapi, "RevertToSelf");
    p_OpenThreadToken = (fn_OpenThreadToken)GetProcAddress(advapi, "OpenThreadToken");
    p_OpenProcessToken = (fn_OpenProcessToken)GetProcAddress(advapi, "OpenProcessToken");
    p_GetTokenInformation = (fn_GetTokenInformation)GetProcAddress(advapi, "GetTokenInformation");
    p_EqualSid = (fn_EqualSid)GetProcAddress(advapi, "EqualSid");
  }

  HMODULE ucrt = GetModuleHandleW(L"ucrtbase.dll");
  if (ucrt) {
    p_ucrt_get_osfhandle = (fn_get_osfhandle)GetProcAddress(ucrt, "_get_osfhandle");
  }

  return p_napi_define_properties && p_napi_get_cb_info && p_napi_get_value_int32 &&
         p_napi_get_boolean && p_napi_get_undefined && p_napi_throw_error;
}
#define napi_define_properties p_napi_define_properties
#define napi_get_cb_info p_napi_get_cb_info
#define napi_get_value_int32 p_napi_get_value_int32
#define napi_get_boolean p_napi_get_boolean
#define napi_get_undefined p_napi_get_undefined
#define napi_throw_error p_napi_throw_error
#else
extern napi_status napi_define_properties(
    napi_env env, napi_value object, size_t property_count, const napi_property_descriptor* properties);
extern napi_status napi_get_cb_info(
    napi_env env, napi_callback_info cbinfo, size_t* argc, napi_value* argv, napi_value* this_arg, void** data);
extern napi_status napi_get_value_int32(napi_env env, napi_value value, int32_t* result);
extern napi_status napi_get_boolean(napi_env env, int value, napi_value* result);
extern napi_status napi_get_undefined(napi_env env, napi_value* result);
extern napi_status napi_throw_error(napi_env env, const char* code, const char* msg);
#endif

static napi_value js_set_non_dumpable(napi_env env, napi_callback_info info) {
  (void)info;
#ifdef __linux__
  if (prctl(PR_SET_DUMPABLE, 0, 0, 0, 0) != 0) {
    napi_throw_error(env, "ERR_PRCTL_DUMPABLE", "prctl(PR_SET_DUMPABLE, 0) failed");
    return NULL;
  }
#endif
  napi_value undef = NULL;
  napi_get_undefined(env, &undef);
  return undef;
}

static int read_fd_arg(napi_env env, napi_callback_info info, int32_t* out_fd) {
  size_t argc = 1;
  napi_value argv[1] = {NULL};
  if (napi_get_cb_info(env, info, &argc, argv, NULL, NULL) != napi_ok || argc < 1) {
    napi_throw_error(env, "ERR_INVALID_ARGS", "Expected file descriptor argument");
    return 0;
  }
  if (napi_get_value_int32(env, argv[0], out_fd) != napi_ok || *out_fd < 0) {
    napi_throw_error(env, "ERR_INVALID_FD", "Expected non-negative integer fd");
    return 0;
  }
  return 1;
}

#ifdef _WIN32
static HANDLE win_get_osfhandle(int fd) {
  if (p_ucrt_get_osfhandle) {
    return (HANDLE)p_ucrt_get_osfhandle(fd);
  }
  return (HANDLE)_get_osfhandle(fd);
}
#endif

static napi_value js_try_lock_exclusive(napi_env env, napi_callback_info info) {
  int32_t fd = -1;
  if (!read_fd_arg(env, info, &fd)) {
    return NULL;
  }

  int acquired = 0;
#ifdef _WIN32
  HANDLE handle = win_get_osfhandle(fd);
  if (handle == INVALID_HANDLE_VALUE) {
    napi_throw_error(env, "ERR_INVALID_FD", "_get_osfhandle failed");
    return NULL;
  }
  OVERLAPPED ov;
  ZeroMemory(&ov, sizeof(ov));
  if (LockFileEx(handle, LOCKFILE_EXCLUSIVE_LOCK | LOCKFILE_FAIL_IMMEDIATELY, 0, 1, 0, &ov)) {
    acquired = 1;
  } else {
    DWORD err = GetLastError();
    if (err != ERROR_LOCK_VIOLATION) {
      napi_throw_error(env, "ERR_LOCK_FAILED", "LockFileEx failed");
      return NULL;
    }
  }
#else
  while (1) {
    if (flock(fd, LOCK_EX | LOCK_NB) == 0) {
      acquired = 1;
      break;
    }
    if (errno == EINTR) {
      continue;
    }
    if (errno == EWOULDBLOCK || errno == EAGAIN) {
      acquired = 0;
      break;
    }
    napi_throw_error(env, "ERR_LOCK_FAILED", "flock(LOCK_EX | LOCK_NB) failed");
    return NULL;
  }
#endif

  napi_value result = NULL;
  napi_get_boolean(env, acquired, &result);
  return result;
}

static napi_value js_unlock_file(napi_env env, napi_callback_info info) {
  int32_t fd = -1;
  if (!read_fd_arg(env, info, &fd)) {
    return NULL;
  }

#ifdef _WIN32
  HANDLE handle = win_get_osfhandle(fd);
  if (handle != INVALID_HANDLE_VALUE) {
    OVERLAPPED ov;
    ZeroMemory(&ov, sizeof(ov));
    UnlockFileEx(handle, 0, 1, 0, &ov);
  }
#else
  while (flock(fd, LOCK_UN) != 0 && errno == EINTR) {
  }
#endif

  napi_value undef = NULL;
  napi_get_undefined(env, &undef);
  return undef;
}

static napi_value js_is_pipe_client_same_user(napi_env env, napi_callback_info info) {
  int32_t fd = -1;
  if (!read_fd_arg(env, info, &fd)) {
    return NULL;
  }

  int same = 0;
#ifdef _WIN32
  if (p_ImpersonateNamedPipeClient && p_RevertToSelf && p_OpenThreadToken &&
      p_OpenProcessToken && p_GetTokenInformation && p_EqualSid) {
    HANDLE pipe = win_get_osfhandle(fd);
    HANDLE clientToken = NULL;
    HANDLE selfToken = NULL;
    if (pipe != INVALID_HANDLE_VALUE && p_ImpersonateNamedPipeClient(pipe)) {
      BOOL gotClient = p_OpenThreadToken(GetCurrentThread(), TOKEN_QUERY, TRUE, &clientToken);
      p_RevertToSelf();
      if (gotClient && clientToken &&
          p_OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &selfToken)) {
        BYTE clientBuf[256];
        BYTE selfBuf[256];
        DWORD clientLen = 0;
        DWORD selfLen = 0;
        if (p_GetTokenInformation(clientToken, TokenUser, clientBuf, sizeof(clientBuf), &clientLen) &&
            p_GetTokenInformation(selfToken, TokenUser, selfBuf, sizeof(selfBuf), &selfLen)) {
          TOKEN_USER* cu = (TOKEN_USER*)clientBuf;
          TOKEN_USER* su = (TOKEN_USER*)selfBuf;
          if (p_EqualSid(cu->User.Sid, su->User.Sid)) {
            same = 1;
          }
        }
      }
      if (clientToken) CloseHandle(clientToken);
      if (selfToken) CloseHandle(selfToken);
    }
  }
#else
  (void)fd;
  same = 1;
#endif

  napi_value result = NULL;
  napi_get_boolean(env, same, &result);
  return result;
}

static napi_value init_addon(napi_env env, napi_value exports) {
#ifdef _WIN32
  if (!resolve_napi_symbols()) {
    return NULL;
  }
#endif
  napi_property_descriptor props[] = {
      {"setNonDumpable", NULL, js_set_non_dumpable, NULL, NULL, NULL, napi_enumerable, NULL},
      {"tryLockExclusive", NULL, js_try_lock_exclusive, NULL, NULL, NULL, napi_enumerable, NULL},
      {"unlockFile", NULL, js_unlock_file, NULL, NULL, NULL, napi_enumerable, NULL},
      {"isPipeClientSameUser", NULL, js_is_pipe_client_same_user, NULL, NULL, NULL, napi_enumerable, NULL},
  };
  if (napi_define_properties(env, exports, 4, props) != napi_ok) {
    return NULL;
  }
  return exports;
}

NAPI_EXPORT napi_value napi_register_module_v1(napi_env env, napi_value exports) {
  return init_addon(env, exports);
}
