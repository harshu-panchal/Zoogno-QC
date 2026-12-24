import React, { useMemo, useEffect, Suspense, useState, useRef } from 'react';
import { lazyWithRetry as lazy } from '../../shared/utils/lazyWithRetry';
import { createBrowserRouter, RouterProvider, Outlet, Navigate, useLocation, useOutlet, useParams } from 'react-router-dom';
import ProtectedRoute from '../guards/ProtectedRoute';
import GuestGuard from '../guards/GuestGuard';
import RoleGuard from '../guards/RoleGuard';
import { UserRole } from '../constants/roles';
import RootErrorBoundary from '../../shared/components/RootErrorBoundary';
import { setActiveRole, ROLES } from '../auth/activeRoleStore';

// Providers for Customer Module
import { WishlistProvider } from '../../modules/customer/context/WishlistContext';
import { CartProvider } from '../../modules/customer/context/CartContext';
import { CartAnimationProvider } from '../../modules/customer/context/CartAnimationContext';
import { ProductDetailProvider } from '../../modules/customer/context/ProductDetailContext';
import { LocationProvider } from '../../modules/customer/context/LocationContext';
import ScrollToTop from '../../modules/customer/components/shared/ScrollToTop';

// Public Pages
// These four are role-specific (seller/admin/delivery) auth entry points a
// customer never visits — previously statically imported, so every customer
// downloaded their code (including DeliveryAuth's tesseract.js OCR engine,
// several MB, used only for delivery-partner ID scanning) on first load.
// Authentication is not part of the home-page critical path either.
const Auth = lazy(() => import('../../modules/seller/pages/Auth'));
const ApplicationPending = lazy(() => import('../../modules/seller/pages/ApplicationPending'));
const AdminAuth = lazy(() => import('../../modules/admin/pages/AdminAuth'));
const VerifyEmail = lazy(() => import('../../modules/admin/pages/VerifyEmail'));
const DeliveryAuth = lazy(() => import('../../modules/delivery/pages/DeliveryAuth'));
const CustomerAuth = lazy(() => import('../../modules/customer/pages/CustomerAuth'));

// Customer Pages (lazy-loaded)
const Home = lazy(() => import('../../modules/customer/pages/Home'));
const CategoriesPage = lazy(() => import('../../modules/customer/pages/CategoriesPage'));
const CategoryProductsPage = lazy(() => import('../../modules/customer/pages/CategoryProductsPage'));
const WishlistPage = lazy(() => import('../../modules/customer/pages/WishlistPage'));
const OffersPage = lazy(() => import('../../modules/customer/pages/OffersPage'));
const ShopByStorePage = lazy(() => import('../../modules/customer/pages/ShopByStorePage'));
const ProfilePage = lazy(() => import('../../modules/customer/pages/ProfilePage'));
const OrdersPage = lazy(() => import('../../modules/customer/pages/OrdersPage'));
const OrderTransactionsPage = lazy(() => import('../../modules/customer/pages/OrderTransactionsPage'));
const AddressesPage = lazy(() => import('../../modules/customer/pages/AddressesPage'));
const SettingsPage = lazy(() => import('../../modules/customer/pages/SettingsPage'));
const SupportPage = lazy(() => import('../../modules/customer/pages/SupportPage'));
const ChatPage = lazy(() => import('../../modules/customer/pages/ChatPage'));
const TermsPage = lazy(() => import('../../modules/customer/pages/TermsPage'));
const PrivacyPage = lazy(() => import('../../modules/customer/pages/PrivacyPage'));
const AboutPage = lazy(() => import('../../modules/customer/pages/AboutPage'));
const EditProfilePage = lazy(() => import('../../modules/customer/pages/EditProfilePage'));
const OrderDetailPage = lazy(() => import('../../modules/customer/pages/OrderDetailPage'));
const ProductDetailPage = lazy(() => import('../../modules/customer/pages/ProductDetailPage'));
const ProductReviewsPage = lazy(() => import('../../modules/customer/pages/ProductReviewsPage'));
const ProductsPage = lazy(() => import('../../modules/customer/pages/ProductsPage'));
const CheckoutPage = lazy(() => import('../../modules/customer/pages/CheckoutPage'));
const PaymentStatusPage = lazy(() => import('../../modules/customer/pages/PaymentStatusPage'));
const SearchPage = lazy(() => import('../../modules/customer/pages/SearchPage'));
const WalletPage = lazy(() => import('../../modules/customer/pages/WalletPage'));
const StorefrontPage = lazy(() => import('../../modules/customer/pages/StorefrontPage'));
const WriteToFounderPage = lazy(() => import('../../modules/customer/pages/WriteToFounderPage'));

// Lazy load heavy modules
const SellerModule = lazy(() => import('../../modules/seller/routes/index'));
const AdminModule = lazy(() => import('../../modules/admin/routes/index'));
const DeliveryModule = lazy(() => import('../../modules/delivery/routes/index'));

import CustomerLayout from '../../modules/customer/components/layout/CustomerLayout';

const ShareRedirect = () => {
    const { id } = useParams();
    return <Navigate to={`/product/${id}`} replace />;
};

const CustomerLayoutWrapper = () => {
    const location = useLocation();
    const outlet = useOutlet();
    const backgroundOutletRef = useRef(outlet);
    const isProductModalRoute =
        location.pathname.startsWith('/product/') &&
        location.state?.productModal === true;

    // Keep the existing page mounted behind a card-opened product modal.
    // Otherwise navigation remounts Home and repeats all of its API/render
    // work during the sheet's first animation frames.
    if (!isProductModalRoute) {
        backgroundOutletRef.current = outlet;
    }

    useEffect(() => {
        setActiveRole(ROLES.CUSTOMER);
    }, []);

    return (
        <LocationProvider>
            <WishlistProvider>
                <CartProvider>
                    <CartAnimationProvider>
                        <ProductDetailProvider>
                            <ScrollToTop />
                            <CustomerLayout>
                                <Suspense fallback={null}>
                                    {isProductModalRoute ? backgroundOutletRef.current : outlet}
                                </Suspense>
                            </CustomerLayout>
                        </ProductDetailProvider>
                    </CartAnimationProvider>
                </CartProvider>
            </WishlistProvider>
        </LocationProvider>
    );
};

const AppRouter = () => {
    const router = useMemo(() => createBrowserRouter([
        {
            path: '/',
            element: <Outlet />,
            errorElement: <RootErrorBoundary />,
            children: [
                {
                    path: 'login',
                    element: <GuestGuard><CustomerAuth /></GuestGuard>,
                },
                {
                    path: 'signup',
                    element: <GuestGuard><CustomerAuth /></GuestGuard>,
                },
                {
                    path: 'seller/auth',
                    element: <GuestGuard><Auth /></GuestGuard>,
                },
                {
                    path: 'seller/pending-approval',
                    element: <ProtectedRoute><ApplicationPending /></ProtectedRoute>,
                },
                {
                    path: 'admin/auth',
                    element: <GuestGuard><AdminAuth /></GuestGuard>,
                },
                {
                    path: 'admin/verify-email',
                    element: <GuestGuard><VerifyEmail /></GuestGuard>,
                },
                {
                    path: 'delivery/auth',
                    element: <GuestGuard><DeliveryAuth /></GuestGuard>,
                },
                {
                    path: 'seller/*',
                    element: (
                        <ProtectedRoute>
                            <RoleGuard allowedRoles={[UserRole.SELLER]}>
                                <SellerModule />
                            </RoleGuard>
                        </ProtectedRoute>
                    ),
                },
                {
                    path: 'admin/*',
                    element: (
                        <ProtectedRoute>
                            <RoleGuard allowedRoles={[UserRole.ADMIN]}>
                                <AdminModule />
                            </RoleGuard>
                        </ProtectedRoute>
                    ),
                },
                {
                    path: 'delivery/*',
                    element: (
                        <ProtectedRoute>
                            <RoleGuard allowedRoles={[UserRole.DELIVERY]}>
                                <DeliveryModule />
                            </RoleGuard>
                        </ProtectedRoute>
                    ),
                },
                {
                    path: 'unauthorized',
                    element: <div className="flex h-screen items-center justify-center font-outfit">Unauthorized Access</div>,
                },
                {
                    path: 'product/:id/reviews',
                    element: <ProductReviewsPage />
                },
                {
                    path: 'write-to-founder',
                    element: <ProtectedRoute><WriteToFounderPage /></ProtectedRoute>
                },
                {
                    element: <CustomerLayoutWrapper />,
                    children: [
                        { index: true, element: <Home /> },
                        { path: 'categories', element: <CategoriesPage /> },
                        { path: 'category/:categoryName', element: <CategoryProductsPage /> },
                        { path: 'products', element: <ProductsPage /> },
                        { path: 'product/:id', element: <ProductDetailPage /> },
                        { path: 'share/product/:id', element: <ShareRedirect /> },
                        { path: 'terms', element: <TermsPage /> },
                        { path: 'privacy', element: <PrivacyPage /> },
                        { path: 'about', element: <AboutPage /> },
                        { path: 'offers', element: <OffersPage /> },
                        { path: 'shop-by-store', element: <ShopByStorePage /> },
                        { path: 'store/:sellerId', element: <StorefrontPage /> },
                        { path: 'wishlist', element: <ProtectedRoute><WishlistPage /></ProtectedRoute> },
                        { path: 'orders', element: <ProtectedRoute><OrdersPage /></ProtectedRoute> },
                        { path: 'orders/:orderId', element: <ProtectedRoute><OrderDetailPage /></ProtectedRoute> },
                        { path: 'transactions', element: <ProtectedRoute><OrderTransactionsPage /></ProtectedRoute> },
                        { path: 'addresses', element: <ProtectedRoute><AddressesPage /></ProtectedRoute> },
                        { path: 'settings', element: <ProtectedRoute><SettingsPage /></ProtectedRoute> },
                        { path: 'support', element: <ProtectedRoute><SupportPage /></ProtectedRoute> },
                        { path: 'chat', element: <ProtectedRoute><ChatPage /></ProtectedRoute> },
                        { path: 'checkout', element: <ProtectedRoute><CheckoutPage /></ProtectedRoute> },
                        { path: 'payment-status', element: <PaymentStatusPage /> },
                        { path: 'profile', element: <ProtectedRoute><ProfilePage /></ProtectedRoute> },
                        { path: 'profile/edit', element: <ProtectedRoute><EditProfilePage /></ProtectedRoute> },
                        { path: 'wallet', element: <ProtectedRoute><WalletPage /></ProtectedRoute> },
                        { path: 'search', element: <SearchPage /> },
                    ]
                },
                {
                    path: '*',
                    element: <Navigate to="/" replace />
                }
            ]
        }
    ]), []);

    return <RouterProvider router={router} />;
};

export default AppRouter;
