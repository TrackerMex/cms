import { lazy, Suspense } from "react";
import { Redirect, Route, Switch } from "wouter";
import { Layout } from "./components/Layout";
import { UserContext, useMeQuery } from "./lib/session";
import { LoginPage } from "./pages/Login";
import { HomePage } from "./pages/Home";
import { ServicesPage } from "./pages/Services";

// Pantallas secundarias en chunks separados: la carga inicial solo trae login + inicio + listado.
const ServiceDetailPage = lazy(() => import("./pages/ServiceDetail"));
const ServiceFormPage = lazy(() => import("./pages/ServiceForm"));
const AgendaPage = lazy(() => import("./pages/Agenda"));
const ReportsPage = lazy(() => import("./pages/Reports"));

export function App() {
  const { data: user, isPending } = useMeQuery();
  if (isPending) return <FullScreenMessage text="Cargando…" />;
  if (!user) return <LoginPage />;
  return (
    <UserContext.Provider value={user}>
      <Layout>
        <Suspense fallback={<FullScreenMessage text="Cargando…" />}>
          <Switch>
            <Route path="/" component={HomePage} />
            <Route path="/servicios" component={ServicesPage} />
            <Route path="/servicios/nuevo" component={ServiceFormPage} />
            <Route path="/servicios/:id/editar" component={ServiceFormPage} />
            <Route path="/servicios/:id/coordinar">{() => <ServiceDetailPage view="coordinate" />}</Route>
            <Route path="/servicios/:id/resultado">{() => <ServiceDetailPage view="result" />}</Route>
            <Route path="/servicios/:id/abrir">{() => <ServiceDetailPage view="open" />}</Route>
            <Route path="/servicios/:id">{() => <ServiceDetailPage view="manage" />}</Route>
            <Route path="/agenda" component={AgendaPage} />
            <Route path="/informes" component={ReportsPage} />
            <Route><Redirect to="/" /></Route>
          </Switch>
        </Suspense>
      </Layout>
    </UserContext.Provider>
  );
}

function FullScreenMessage({ text }: { text: string }) {
  return <div className="empty-services" role="status"><p>{text}</p></div>;
}
