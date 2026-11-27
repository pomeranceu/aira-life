# shortcut: Windows has no pwd module; SearXNG imports it only to print the user name in a Valkey error message.
import getpass
from types import SimpleNamespace
def getpwuid(uid):
    return SimpleNamespace(pw_name=getpass.getuser())
