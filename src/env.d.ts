/// <reference path="../worker-configuration.d.ts" />
declare namespace App {
  interface Locals {
    usuario?: import('./lib/admin/auth').UsuarioSessao;
    /** Endereço que a pessoa vê, quando a página é montada por /ao-vivo/ */
    caminho?: string;
  }
  interface SessionData {
    usuario: import('./lib/admin/auth').UsuarioSessao;
  }
}
