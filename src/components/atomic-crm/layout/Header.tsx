import {
  FileText,
  Import,
  Mail,
  Phone,
  Receipt,
  Settings,
  User,
  Users,
} from "lucide-react";
import { CanAccess, useTranslate, useUserMenu } from "ra-core";
import { Link, matchPath, useLocation } from "react-router";
import { RefreshButton } from "@/components/admin/refresh-button";
import { ThemeModeToggle } from "@/components/admin/theme-mode-toggle";
import { UserMenu } from "@/components/admin/user-menu";
import { DropdownMenuItem } from "@/components/ui/dropdown-menu";

import { useConfigurationContext } from "../root/ConfigurationContext";
import { ImportPage } from "../misc/ImportPage";
import { ChangelogPage } from "../misc/ChangelogPage";
import { LeadNotificationsBell } from "../leadFixes/LeadNotificationsBell";
import { useCallReports } from "../callReports/useCallReports";
import { LanguageSwitch } from "../i18n/LanguageSwitch";

import { tx } from "@/components/atomic-crm/i18n/tx";

const Header = () => {
  const { darkModeLogo, lightModeLogo, title } = useConfigurationContext();
  const location = useLocation();
  const translate = useTranslate();
  const { showAdmin: callReportsAdmin, admin: isAdmin } = useCallReports();

  let currentPath: string | boolean = "/";
  if (matchPath("/", location.pathname)) {
    currentPath = "/";
  } else if (matchPath("/contacts/*", location.pathname)) {
    currentPath = "/contacts";
  } else if (matchPath("/meetings/*", location.pathname)) {
    currentPath = "/meetings";
  } else if (matchPath("/call-check/*", location.pathname)) {
    currentPath = "/call-check";
  } else if (matchPath("/team-report/*", location.pathname)) {
    currentPath = "/team-report";
  } else if (matchPath("/cadence-timing/*", location.pathname)) {
    currentPath = "/cadence-timing";
  } else {
    currentPath = false;
  }

  return (
    <>
      <nav className="grow">
        <header className="bg-card border-b">
          <div className="px-4 md:px-10">
            <div className="flex justify-between items-stretch h-14 flex-1">
              <Link
                to="/"
                className="flex items-center gap-2.5 text-foreground no-underline"
              >
                <img
                  className="[.light_&]:hidden h-6"
                  src={darkModeLogo}
                  alt={title}
                />
                <img
                  className="[.dark_&]:hidden h-6"
                  src={lightModeLogo}
                  alt={title}
                />
                <h1 className="text-[15px] font-semibold tracking-tight">
                  {title}
                </h1>
              </Link>
              <div className="h-full">
                <nav className="flex h-full gap-1">
                  <NavigationTab
                    label={translate("ra.page.dashboard")}
                    to="/"
                    isActive={currentPath === "/"}
                  />
                  <NavigationTab
                    label={translate("resources.contacts.name", {
                      smart_count: 2,
                    })}
                    to="/contacts"
                    isActive={currentPath === "/contacts"}
                  />
                  <NavigationTab
                    label={tx("Meetings")}
                    to="/meetings"
                    isActive={currentPath === "/meetings"}
                  />
                  <NavigationTab
                    label={tx("Call check")}
                    to="/call-check"
                    isActive={currentPath === "/call-check"}
                  />
                  {callReportsAdmin && (
                    <NavigationTab
                      label={tx("Team report")}
                      to="/team-report"
                      isActive={currentPath === "/team-report"}
                    />
                  )}
                  {callReportsAdmin && (
                    <NavigationTab
                      label={tx("Cadence timing")}
                      to="/cadence-timing"
                      isActive={currentPath === "/cadence-timing"}
                    />
                  )}
                </nav>
              </div>
              <div className="flex items-center gap-1">
                <LeadNotificationsBell />
                <LanguageSwitch />
                <ThemeModeToggle />
                <RefreshButton />
                <UserMenu>
                  <ProfileMenu />
                  <CanAccess resource="sales" action="list">
                    <UsersMenu />
                  </CanAccess>
                  <CanAccess resource="configuration" action="edit">
                    <SettingsMenu />
                  </CanAccess>
                  {callReportsAdmin && <PhoneExtensionsMenu />}
                  {isAdmin && <EmailTemplatesMenu />}
                  {isAdmin && <InvoiceSettingsMenu />}
                  <ImportFromJsonMenuItem />
                  <ChangelogMenuItem />
                </UserMenu>
              </div>
            </div>
          </div>
        </header>
      </nav>
    </>
  );
};

const NavigationTab = ({
  label,
  to,
  isActive,
}: {
  label: string;
  to: string;
  isActive: boolean;
}) => (
  <Link
    to={to}
    className={`flex h-full items-center px-3.5 text-sm font-medium transition-colors border-b-2 -mb-px ${
      isActive
        ? "text-foreground border-primary"
        : "text-muted-foreground border-transparent hover:text-foreground"
    }`}
  >
    {label}
  </Link>
);

const UsersMenu = () => {
  const translate = useTranslate();
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<UsersMenu> must be used inside <UserMenu?");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to="/sales" className="flex items-center gap-2">
        <Users />
        {translate("resources.sales.name", { smart_count: 2 })}
      </Link>
    </DropdownMenuItem>
  );
};

const ProfileMenu = () => {
  const translate = useTranslate();
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<ProfileMenu> must be used inside <UserMenu?");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to="/profile" className="flex items-center gap-2">
        <User />
        {translate("crm.profile.title")}
      </Link>
    </DropdownMenuItem>
  );
};

const SettingsMenu = () => {
  const translate = useTranslate();
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<SettingsMenu> must be used inside <UserMenu>");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to="/settings" className="flex items-center gap-2">
        <Settings />
        {translate("crm.settings.title")}
      </Link>
    </DropdownMenuItem>
  );
};

const EmailTemplatesMenu = () => {
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<EmailTemplatesMenu> must be used inside <UserMenu>");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to="/email-templates" className="flex items-center gap-2">
        <Mail />
        {tx("Email templates")}
      </Link>
    </DropdownMenuItem>
  );
};

const InvoiceSettingsMenu = () => {
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<InvoiceSettingsMenu> must be used inside <UserMenu>");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to="/invoice-settings" className="flex items-center gap-2">
        <Receipt />
        {tx("Invoice price")}
      </Link>
    </DropdownMenuItem>
  );
};

const PhoneExtensionsMenu = () => {
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<PhoneExtensionsMenu> must be used inside <UserMenu>");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to="/call-settings" className="flex items-center gap-2">
        <Phone />
        {tx("Phone extensions")}
      </Link>
    </DropdownMenuItem>
  );
};

const ImportFromJsonMenuItem = () => {
  const translate = useTranslate();
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<ImportFromJsonMenuItem> must be used inside <UserMenu>");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to={ImportPage.path} className="flex items-center gap-2">
        <Import />
        {translate("crm.header.import_data")}
      </Link>
    </DropdownMenuItem>
  );
};

const ChangelogMenuItem = () => {
  const translate = useTranslate();
  const userMenuContext = useUserMenu();
  if (!userMenuContext) {
    throw new Error("<ChangelogMenuItem> must be used inside <UserMenu>");
  }
  return (
    <DropdownMenuItem asChild onClick={userMenuContext.onClose}>
      <Link to={ChangelogPage.path} className="flex items-center gap-2">
        <FileText />
        {translate("crm.changelog.title")}
      </Link>
    </DropdownMenuItem>
  );
};
export default Header;
