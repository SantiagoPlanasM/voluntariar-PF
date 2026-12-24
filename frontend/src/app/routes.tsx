import { createBrowserRouter } from 'react-router';
import { Root } from './components/Root';
import { NGOLayout } from './components/NGOLayout';
import { CompanyLayout } from './components/CompanyLayout';
import { PublicFeed } from './components/PublicFeed';
import { ProjectDetails } from './components/ProjectDetails';
import { ExploreScreen } from './components/ExploreScreen';
import { NotFoundPage } from './components/NotFoundPage';
import { screen } from './lazyScreen';

// Lo importado arriba va en el archivo inicial: la portada y lo que se toca desde ahí. Estas se bajan al abrirlas, así quien
// visita no paga los paneles, el mapa ni el certificado (lo controla firstLoad.test.ts).
const mainFeed = screen(() => import('./components/MainFeed').then(m => <m.MainFeed />));
const volunteerProfile = screen(() => import('./components/VolunteerProfile').then(m => <m.VolunteerProfile />));
const volunteerPublicProfile = screen(() => import('./components/VolunteerPublicProfile').then(m => <m.VolunteerPublicProfile />));
const donationReturn = screen(() => import('./components/DonationReturn').then(m => <m.DonationReturn />));
const deleteAccount = screen(() => import('./components/DeleteAccountPage').then(m => <m.DeleteAccountPage />));
const resetPassword = screen(() => import('./components/ResetPasswordPage').then(m => <m.ResetPasswordPage />));
const privacy = screen(() => import('./components/PrivacyPage').then(m => <m.PrivacyPage />));
const ngoDashboard = screen(() => import('./components/NGODashboard').then(m => <m.NGODashboard />));
const ngoProjectDetail = screen(() => import('./components/NGOProjectDetail').then(m => <m.NGOProjectDetail />));
const teamProjectDetail = screen(() => import('./components/NGOProjectDetail').then(m => <m.NGOProjectDetail team />));
const createVoluntariado = screen(() => import('./components/CreateVoluntariado').then(m => <m.CreateVoluntariado />));
const ngoOwnProfile = screen(() => import('./components/NGOOwnProfile').then(m => <m.NGOOwnProfile />));
const mercadoPagoReturn = screen(() => import('./components/MercadoPagoReturn').then(m => <m.MercadoPagoReturn />));
const ngoPatrocinios = screen(() => import('./components/NGOPatrocinios').then(m => <m.NGOPatrocinios />));
const sponsorshipAgreement = screen(() => import('./components/SponsorshipAgreementScreen').then(m => <m.SponsorshipAgreementScreen />));
const sponsorshipHistory = screen(() => import('./components/SponsorshipHistoryScreen').then(m => <m.SponsorshipHistoryScreen />));
const companyOwnProfile = screen(() => import('./components/CompanyOwnProfile').then(m => <m.CompanyOwnProfile />));
const companyDashboard = screen(() => import('./components/CompanyDashboard').then(m => <m.CompanyDashboard />));
const companyEmployees = screen(() => import('./components/CompanyEmployees').then(m => <m.CompanyEmployees />));
const companyPublicProfile = screen(() => import('./components/CompanyPublicProfile').then(m => <m.CompanyPublicProfile />));
const myParticipation = screen(() => import('./components/MyParticipation').then(m => <m.MyParticipation />));
const certificate = screen(() => import('./components/CertificatePage').then(m => <m.CertificatePage />));
const notifications = screen(() => import('./components/NotificationsScreen').then(m => <m.NotificationsScreen />));
const panelNotifications = screen(() => import('./components/NotificationsScreen').then(m => <m.NotificationsScreen inPanel />));
const ngoPublicProfile = screen(() => import('./components/NGOPublicProfile').then(m => <m.NGOPublicProfile />));
const ngoKPIs = screen(() => import('./components/NGOKPIs').then(m => <m.NGOKPIs />));
const messages = screen(() => import('./components/MessagesScreen').then(m => <m.MessagesScreen />));
const chatThread = screen(() => import('./components/ChatThread').then(m => <m.ChatThread />));
const assistant = screen(() => import('./components/AssistantScreen').then(m => <m.AssistantScreen />));
const settings = screen(() => import('./components/SettingsScreen').then(m => <m.SettingsScreen />));
const moments = screen(() => import('./components/MomentsPage').then(m => <m.MomentsPage />));
const ngoMoments = screen(() => import('./components/NGOMoments').then(m => <m.NGOMoments />));
const ngoTeam = screen(() => import('./components/NGOTeam').then(m => <m.NGOTeam />));
const teamPanel = screen(() => import('./components/TeamPanel').then(m => <m.TeamPanel />));
const ngoValidation = screen(() => import('./components/NGOValidation').then(m => <m.NGOValidationScreen />));
const adminValidations = screen(() => import('./components/AdminValidations').then(m => <m.AdminValidations />));
const ngoApplications = screen(() => import('./components/NGOApplications').then(m => <m.NGOApplications />));
const teamApplications = screen(() => import('./components/NGOApplications').then(m => <m.NGOApplications team />));

export const router = createBrowserRouter([
  {
    path: '/',
    Component: Root,
    children: [
      { index: true,             Component: PublicFeed },
      { path: 'feed',            ...mainFeed },
      { path: 'project/:id',     Component: ProjectDetails },
      { path: 'projects/:id',    Component: ProjectDetails },
      { path: 'profile',         ...volunteerProfile },
      { path: 'explore',         Component: ExploreScreen },
      { path: 'participation',   ...myParticipation },
      { path: 'certificado/:enrollmentId', ...certificate }, // certificado de participación (§269)
      { path: 'notifications',   ...notifications },
      { path: 'momentos',        ...moments },
      { path: 'messages',        ...messages },
      { path: 'messages/asistente', ...assistant },
      { path: 'messages/:userId', ...chatThread },
      { path: 'ngo/:id',         ...ngoPublicProfile },
      { path: 'company/:id',     ...companyPublicProfile },
      { path: 'volunteer/:id',   ...volunteerPublicProfile },
      { path: 'donaciones/vuelta', ...donationReturn },   // vuelta desde Mercado Pago (§172)
      { path: 'cuenta/borrar',   ...deleteAccount },   // link del email para borrar la cuenta (§178)
      { path: 'restablecer',     ...resetPassword },   // link del email de "¿Olvidaste tu contraseña?" (§275)
      { path: 'privacidad',      ...privacy },            // privacidad y términos (§179)
      { path: 'settings',        ...settings },         // configuración: CV, tema, cerrar sesión, borrar cuenta (§240)
      { path: 'equipo/:ngoId',   ...teamPanel },                // panel del miembro del equipo de una ONG (§296)
      { path: 'equipo/:ngoId/project/:projectId', ...teamProjectDetail }, // la gestión de un voluntariado, desde el equipo
      { path: 'equipo/:ngoId/postulaciones', ...teamApplications }, // postulaciones de la ONG, desde la coordinación (§319)
      { path: 'admin/validaciones', ...adminValidations },   // panel de admin (§317): cualquier rol; la API exige ADMIN_EMAILS
      { path: '*',               Component: NotFoundPage },           // URL que no existe: antes, la pantalla de desarrollador de React Router (D28, §247)
    ],
  },
  {
    path: '/ngo',
    Component: NGOLayout,
    children: [
      { index: true,                              ...ngoDashboard },
      { path: 'dashboard',                        ...ngoDashboard },
      { path: 'dashboard/project/:projectId',     ...ngoProjectDetail },
      { path: 'dashboard/project/:projectId/editar', ...createVoluntariado }, // editar un voluntariado (§255)
      { path: 'create',                           ...createVoluntariado },
      { path: 'profile',                          ...ngoOwnProfile },
      // §218: vuelta de Mercado Pago al vincular la cuenta (MP_OAUTH_REDIRECT_URI = <APP_URL>/ngo/mercadopago/vuelta).
      { path: 'mercadopago/vuelta',               ...mercadoPagoReturn },
      { path: 'patrocinios',                      ...ngoPatrocinios },
      { path: 'patrocinios/:empresaId/:projectId', ...sponsorshipAgreement }, // el acuerdo (§265)
      { path: 'patrocinios/:empresaId/:projectId/historial', ...sponsorshipHistory }, // §326
      { path: 'momentos',                         ...ngoMoments },
      { path: 'equipo',                           ...ngoTeam },   // acceso del equipo (§296)
      { path: 'validacion',                       ...ngoValidation }, // "Validar la ONG" (§317)
      { path: 'postulaciones',                    ...ngoApplications },     // todas las postulaciones (§319)
      { path: 'kpis/:projectId',                  ...ngoKPIs },
      { path: 'messages',                         ...messages },
      { path: 'messages/asistente',               ...assistant },
      { path: 'messages/:userId',                 ...chatThread },
      // §173: antes la ONG no tenía dónde ver sus notificaciones (solo existía /notifications, del voluntario).
      { path: 'notifications',                    ...panelNotifications },
    ],
  },
  {
    path: '/company',
    Component: CompanyLayout,
    children: [
      { index: true,               ...companyOwnProfile },
      { path: 'dashboard',         ...companyDashboard },
      { path: 'empleados',         ...companyEmployees }, // empleados de la empresa (§355)
      { path: 'patrocinios/:empresaId/:projectId', ...sponsorshipAgreement }, // el acuerdo (§265)
      { path: 'patrocinios/:empresaId/:projectId/historial', ...sponsorshipHistory }, // §326
      { path: 'profile',           ...companyOwnProfile },
      { path: 'messages',          ...messages },
      { path: 'messages/asistente', ...assistant },
      { path: 'messages/:userId',  ...chatThread },
    ],
  },
]);

