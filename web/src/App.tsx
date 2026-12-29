import { Navigate, Route, Routes } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api, Meta } from './api';
import { Padded, Shell } from './components/Shell';
import { CommentatorPage } from './pages/Commentator';
import { OverviewPage } from './pages/Overview';
import { GeneralPage } from './pages/General';
import { JsonPage } from './pages/Json';
import { TeamDetailPage } from './pages/TeamDetail';
import { SailorPage } from './pages/Sailor';
import { FleetsPage } from './pages/Fleets';
import { DeclarationsPage } from './pages/Declarations';
import { SettingsPage } from './pages/Settings';
import { GeneratorPage } from './pages/Generator';
import { GtzipGeneratorPage } from './pages/GtzipGenerator';
import { ResultsPage } from './pages/Results';
import { ShowControlPage } from './pages/ShowControl';
import { GraphicsEditorPage } from './pages/GraphicsEditor';
import { DrawPage } from './pages/Draw';
import { DrawOutputPage } from './pages/DrawOutput';
import { TrackingPage } from './pages/Tracking';
import { TrackingMapPage } from './pages/TrackingMap';
import { ImportOutputsPage, MarksPage, RaceBoardPage, SignalsPage, TeamsTrackersPage } from './pages/racing/EventPages';
import { EventsPage } from './pages/racing/Events';
import { SetupPage } from './pages/racing/Setup';
import { ThreeDPage } from './pages/ThreeD';
import { NeedsGraphics, NeedsTracking } from './components/Modules';
import { GfxEditorPage } from './pages/gfx/Editor';
import { GfxLivePage } from './pages/gfx/Live';
import { GfxPreparePage } from './pages/gfx/Prepare';
import { TestRacePage } from './pages/racing/TestRace';
import { RacePage } from './pages/racing/RacePage';

export function useMeta() {
  return useQuery({ queryKey: ['meta'], queryFn: () => api.get<Meta>('/api/meta'), staleTime: 60_000 });
}

export function App() {
  return (
    <Routes>
      {/* Commentator screen on its own, without the menu: what the commentator link opens online. */}
      {/* DRAW stage screen (vMix Browser input), 1536×1024 LED wall, no menu and no login */}
      <Route path="/draw/output" element={<DrawOutputPage />} />
      {/* the 2D tracking map full screen (a second monitor), no menu */}
      <Route path="/tracking-map" element={<TrackingMapPage standalone />} />
      <Route path="*" element={<MainApp />} />
    </Routes>
  );
}

function MainApp() {
  return (
      <Routes>
        <Route element={<Shell />}>
        <Route path="/" element={<Navigate to="/vmix/overview" replace />} />
        <Route path="/vmix" element={<Padded />}>
          <Route index element={<Navigate to="overview" replace />} />
          <Route path="overview" element={<OverviewPage />} />
          <Route path="teams" element={<Navigate to="/vmix/overview" replace />} />
          <Route path="teams/:id" element={<TeamDetailPage />} />
          <Route path="sailors/:id" element={<SailorPage />} />
          <Route path="groups" element={<FleetsPage />} />
          <Route path="fleets" element={<Navigate to="/vmix/groups" replace />} />
          <Route path="declarations" element={<DeclarationsPage />} />
          <Route path="settings" element={<SettingsPage />} />
          <Route path="general" element={<GeneralPage />} />
          <Route path="results" element={<ResultsPage />} />
          <Route path="show" element={<ShowControlPage />} />
          <Route element={<NeedsTracking />}>
            <Route path="tracking" element={<TrackingPage />} />
            <Route path="tracking-map" element={<TrackingMapPage />} />
          </Route>
          <Route path="lowerthirds" element={<Navigate to="/vmix/show" replace />} />
          <Route path="json" element={<JsonPage />} />
          <Route path="generator" element={<GeneratorPage />} />
          <Route path="gtzip" element={<GtzipGeneratorPage />} />
          <Route path="editor" element={<GraphicsEditorPage />} />
        </Route>
        <Route path="/racing" element={<Padded />}>
          <Route path="events" element={<EventsPage />} />
          <Route path="setup" element={<SetupPage />} />
          <Route path="setup/:eventId" element={<SetupPage />} />
          <Route path="setup/:eventId/:step" element={<SetupPage />} />
          <Route element={<NeedsTracking />}>
            <Route index element={<RaceBoardPage />} />
            <Route path="event/:eventId" element={<RaceBoardPage key="other" />} />
            <Route path="test/:eventId" element={<TestRacePage />} />
            <Route path="signals" element={<SignalsPage />} />
            <Route path="teams" element={<TeamsTrackersPage />} />
            <Route path="marks" element={<MarksPage />} />
            <Route path="import" element={<ImportOutputsPage />} />
            <Route path="race/:raceId" element={<RacePage />} />
            <Route path="race/:raceId/:tab" element={<RacePage />} />
          </Route>
        </Route>
        <Route element={<NeedsGraphics />}>
          <Route path="/gfx" element={<Padded />}>
            <Route index element={<Navigate to="prepare" replace />} />
            <Route path="prepare" element={<GfxPreparePage />} />
          </Route>
          <Route path="/gfx/edit/:id" element={<GfxEditorPage />} />
          <Route path="/gfx/live" element={<GfxLivePage />} />
        </Route>
        <Route path="/3d" element={<ThreeDPage />} />
        <Route path="/commentator" element={<CommentatorPage />} />
        <Route path="/draw" element={<DrawPage />} />
        <Route path="*" element={<div className="p-10 text-center text-ink-400">Page not found.</div>} />
        </Route>
      </Routes>
  );
}
