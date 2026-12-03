import { useState } from 'react';
import { useApp } from '@/state/AppContext';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader } from '@/components/ui/card';
import { Lock, Mail } from 'lucide-react';
import { toast } from 'sonner';

export default function LoginPage() {
  const { login, isLoading } = useApp();
  const isMock = (import.meta.env.VITE_USE_MOCK ?? 'true') === 'true';
  const [email, setEmail] = useState(isMock ? 'admin@pos.cl' : '');
  const [password, setPassword] = useState(isMock ? 'admin123' : '');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await login(email, password);
      toast.success('Sesión iniciada');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Error de autenticación');
    }
  };

  return (
    <main className="min-h-dvh flex flex-col items-center justify-center bg-background p-4">
      {/* Nombre del sistema como texto: no hay logo (DESIGN.md). */}
      <div className="w-full max-w-md mb-5 px-1">
        <p className="text-3xl font-bold tracking-tight">Retail Flow</p>
        <p className="text-muted-foreground">Caja, inventario y compras del local.</p>
      </div>
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1.5">
          <h1 className="text-xl font-semibold leading-none">Iniciar sesión</h1>
          <CardDescription>Entra con tu correo y tu contraseña.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Correo electrónico</Label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="email"
                  type="email"
                  name="email"
                  autoComplete="username"
                  inputMode="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="correo@ejemplo.cl…"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10"
                  required
                />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="password">Contraseña</Label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" aria-hidden="true" />
                <Input
                  id="password"
                  type="password"
                  name="password"
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10"
                  required
                />
              </div>
            </div>
            <Button type="submit" className="w-full h-12 text-lg" disabled={isLoading}>
              {isLoading ? 'Ingresando…' : 'Ingresar'}
            </Button>
          </form>
          {import.meta.env.DEV && import.meta.env.VITE_USE_MOCK === 'true' && <div className="mt-6 p-4 bg-muted rounded-lg">
            <p className="text-sm text-muted-foreground mb-2">Credenciales de prueba:</p>
            <p className="text-xs font-mono">Admin: admin@pos.cl / admin123</p>
            <p className="text-xs font-mono">Cajero: cajero@pos.cl / cajero123</p>
          </div>}
        </CardContent>
      </Card>
    </main>
  );
}
