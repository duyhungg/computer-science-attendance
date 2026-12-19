"use client";

import { BookOpenIcon, ScrollTextIcon, UsersIcon } from "lucide-react";
import { AuditTab, ClassesTab, UsersTab } from "@/components/admin";
import { PageHeader } from "@/components/app";
import { Shell } from "@/components/Shell";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export default function AdminPage() {
  return (
    <Shell role="admin">
      {(me) => (
        <>
          <PageHeader eyebrow="Quản trị" title="Quản trị hệ thống" description="Tài khoản, phân công giảng viên và nhật ký thay đổi." />
          <Tabs defaultValue="users">
            <TabsList className="max-w-full justify-start overflow-x-auto">
              <TabsTrigger value="users">
                <UsersIcon /> Tài khoản
              </TabsTrigger>
              <TabsTrigger value="classes">
                <BookOpenIcon /> Lớp học
              </TabsTrigger>
              <TabsTrigger value="audit">
                <ScrollTextIcon /> Nhật ký
              </TabsTrigger>
            </TabsList>
            <TabsContent value="users">
              <UsersTab meId={me.id} />
            </TabsContent>
            <TabsContent value="classes">
              <ClassesTab />
            </TabsContent>
            <TabsContent value="audit">
              <AuditTab />
            </TabsContent>
          </Tabs>
        </>
      )}
    </Shell>
  );
}
